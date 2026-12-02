/**
 * Build a full snapshot of the boards we promise to serve.
 *
 * Why this exists at all: the upstream API takes 12-30 seconds for a single
 * board (measured 2026-12-02; Zhihu did not answer inside 30s). Serving that
 * live through the Worker means every caller waits, and every distinct board
 * they touch costs an upstream call. Pulling twice a day into a snapshot
 * inverts both problems: one slow run, then every read is a KV lookup.
 *
 * Two rules the caller of this module inherits:
 *   1. It is the ONLY place that spends the aggregator key. Nothing else in
 *      the system calls upstream, so there is exactly one place to throttle
 *      and exactly one egress IP -- the docs warn that a key seen from
 *      frequently changing IPs gets disabled outright.
 *   2. A board that fails is recorded as failed, not omitted. A caller must be
 *      able to tell "this board is empty" from "this board was not fetched".
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

const UPSTREAM = "https://api.tophubdata.com";

/** The verticals we promise. Mirrors FREE_PER_CATEGORY below and the MCP enum. */
export const SNAPSHOT_CATEGORIES = [
  "news",
  "tech",
  "entertainment",
  "community",
  "shopping",
  "finance",
] as const;
export type SnapshotCategory = (typeof SNAPSHOT_CATEGORIES)[number];

/** Per-board time budget. Measured worst case was 30s; 45s leaves headroom. */
const BOARD_TIMEOUT_MS = 45_000;
/**
 * Parallel in-flight requests.
 *
 * Deliberately low. The upstream docs are explicit that one key seen from
 * frequently changing IPs is disabled, and while concurrency on a single IP is
 * a different thing, we have no way to test their limiter's tolerance. Four is
 * slow but this runs twice a day in the background where slow is free.
 */
const CONCURRENCY = 6;

export interface SnapshotItem {
  rank: number;
  title: string;
  url: string;
  extra?: string;
  description?: string;
  thumbnail?: string;
}

export interface SnapshotBoard {
  hashid: string;
  name: string;
  display: string;
  domain: string;
  items: SnapshotItem[];
  /** Present instead of items when the upstream call failed. */
  error?: string;
}

export interface Snapshot {
  category: SnapshotCategory;
  generated_at: string;
  /** How many boards we intended to fetch, and how many answered. */
  attempted: number;
  ok: number;
  boards: SnapshotBoard[];
}

interface CatalogueBoard {
  hashid: string;
  name: string;
  display: string;
  domain: string;
  category: string;
}

/** The catalogue the archive already maintains; avoids a 40-page crawl. */
async function loadCatalogue(): Promise<CatalogueBoard[]> {
  const local = join(homedir(), ".hotlens", "boards.json");
  let list: CatalogueBoard[] = [];
  try {
    // Three shapes exist in the wild: a bare array, the archive's
    // {fetchedAt, boards}, and the Worker's {data}. Reading only one of them
    // is how this silently reported "catalogue is empty" against a 499 KB file
    // that was perfectly good.
    const raw = JSON.parse(await readFile(local, "utf8")) as
      | CatalogueBoard[]
      | { boards?: CatalogueBoard[] }
      | { data?: CatalogueBoard[] };
    if (Array.isArray(raw)) list = raw;
    else list = (raw as { boards?: CatalogueBoard[] }).boards ?? (raw as { data?: CatalogueBoard[] }).data ?? [];
  } catch {
    list = [];
  }

  // Fall back to the Worker's cached catalogue rather than re-crawling the
  // upstream 40 pages: that crawl takes ~90s and is what /v1/catalogue exists
  // to avoid.
  if (list.length === 0) {
    const res = await fetch("https://api.hotlens.ai/v1/catalogue", {
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) {
      const body = (await res.json()) as { data?: CatalogueBoard[] };
      list = body.data ?? [];
    }
  }

  if (list.length === 0) throw new Error(`no catalogue available at ${local} or /v1/catalogue`);
  return list;
}

async function fetchBoard(key: string, hashid: string): Promise<SnapshotItem[]> {
  const res = await fetch(`${UPSTREAM}/nodes/${hashid}`, {
    headers: { Authorization: key },
    signal: AbortSignal.timeout(BOARD_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`http ${res.status}`);
  const parsed = (await res.json()) as {
    error?: boolean;
    status?: number;
    message?: string;
    data?: { items?: Array<Record<string, unknown>> };
  };
  if (parsed.error || (parsed.status && parsed.status !== 200)) {
    throw new Error(`upstream ${parsed.status ?? "?"}${parsed.message ? `: ${parsed.message}` : ""}`);
  }
  return (parsed.data?.items ?? [])
    .filter((it) => Boolean(it.title))
    .map((it, i) => ({
      rank: typeof it.rank === "number" && it.rank > 0 ? it.rank : i + 1,
      title: String(it.title ?? ""),
      url: String(it.url ?? ""),
      ...(it.extra ? { extra: String(it.extra) } : {}),
      ...(it.description ? { description: String(it.description) } : {}),
      ...(it.thumbnail ? { thumbnail: String(it.thumbnail) } : {}),
    }));
}

/** Run tasks with a fixed number in flight, preserving input order in output. */
async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

export interface BuildOptions {
  key: string;
  /** Restrict to one vertical, for smoke tests. */
  only?: SnapshotCategory;
  /** Cap boards per vertical, for smoke tests. */
  limitPerCategory?: number;
  log?: (line: string) => void;
}

export async function buildSnapshots(opts: BuildOptions): Promise<Snapshot[]> {
  const log = opts.log ?? (() => {});
  const catalogue = await loadCatalogue();
  const categories = opts.only ? [opts.only] : SNAPSHOT_CATEGORIES;
  const snapshots: Snapshot[] = [];

  for (const category of categories) {
    let boards = catalogue.filter((b) => b.category === category);
    if (opts.limitPerCategory) boards = boards.slice(0, opts.limitPerCategory);
    const startedAt = Date.now();
    log(`[${category}] fetching ${boards.length} boards`);

    let done = 0;
    const results = await pool(boards, CONCURRENCY, async (board) => {
      try {
        const items = await fetchBoard(opts.key, board.hashid);
        done++;
        if (done % 25 === 0) log(`[${category}] ${done}/${boards.length}`);
        return {
          hashid: board.hashid,
          name: board.name,
          display: board.display,
          domain: board.domain,
          items,
        } satisfies SnapshotBoard;
      } catch (err) {
        done++;
        return {
          hashid: board.hashid,
          name: board.name,
          display: board.display,
          domain: board.domain,
          items: [],
          error: err instanceof Error ? err.message : String(err),
        } satisfies SnapshotBoard;
      }
    });

    const ok = results.filter((b) => !b.error).length;
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(0);
    log(`[${category}] ${ok}/${boards.length} ok in ${seconds}s`);

    snapshots.push({
      category,
      generated_at: new Date().toISOString(),
      attempted: boards.length,
      ok,
      boards: results,
    });
  }

  return snapshots;
}
