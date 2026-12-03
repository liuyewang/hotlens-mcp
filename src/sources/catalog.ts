import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Board } from "../types.js";
import { loadConfig } from "../config.js";
import { HOTLENS_FREE_BASE } from "./freeTier.js";
import { fetchJson } from "./types.js";

/**
 * The aggregator's catalogue endpoint is free, but it is paginated at 100 per
 * page and held at least 800 boards on 2026-12-02, so walking it costs eight
 * requests. Caching it for a week turns that into a rounding error; caching it
 * on disk means a restart does not pay for it again.
 */
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PAGES = 40;

/**
 * Verbatim from the provider's documentation, which publishes the cid table
 * with the free /nodes response. Do not "improve" these names: a caller who
 * read the docs will write `ent` and `wxmp`, and a prettier alias makes their
 * query return nothing.
 *
 *   news 综合 / tech 科技 / ent 娱乐 / community 社区 / shopping 购物
 *   finance 财经 / developer 开发者 / university 大学 / organization 政务
 *   blog 博客专栏 / wxmp 微信公众号 / epaper 电子报 / design 设计
 *   other 其他 / widget 小工具
 */
const CID_CATEGORY: Record<string, string> = {
  "1": "news",
  "2": "tech",
  "3": "ent",
  "4": "community",
  "5": "shopping",
  "6": "finance",
  "7": "developer",
  "8": "university",
  "9": "organization",
  "10": "blog",
  "11": "wxmp",
  "12": "epaper",
  "13": "design",
  "0": "other",
  "-1": "widget",
};

interface RawNode {
  hashid?: string;
  name?: string;
  display?: string;
  domain?: string;
  logo?: string;
  cid?: string | number;
  /**
   * Present when the catalogue came from api.hotlens.ai rather than upstream.
   * Authoritative when set: it knows which vertical a board actually belongs to,
   * including the ones we scrape ourselves, which carry no cid at all.
   */
  category?: string;
}

interface NodesResponse {
  error?: boolean;
  /**
   * An array on success. On refusal the API returns `{}` here and an HTTP 200,
   * so never assume this is iterable.
   */
  data?: RawNode[] | Record<string, never>;
  msg?: string;
  status?: number;
}

interface CatalogueFile {
  fetchedAt: number;
  boards: Board[];
}

let memory: CatalogueFile | null = null;

function cachePath(): string {
  return process.env.HOTLENS_CATALOGUE_PATH || join(homedir(), ".hotlens", "boards.json");
}

function readDisk(): CatalogueFile | null {
  try {
    const raw = readFileSync(cachePath(), "utf8");
    const parsed = JSON.parse(raw) as CatalogueFile;
    if (!Array.isArray(parsed.boards) || parsed.boards.length === 0) return null;
    if (Date.now() - parsed.fetchedAt > CACHE_TTL_MS) return null;
    // `category` is derived from cid, never a stored truth: a cache written
    // before the names were corrected must not keep serving the old words.
    return {
      fetchedAt: parsed.fetchedAt,
      boards: parsed.boards.map((board) => ({
        ...board,
        // HotLens owns verticals such as general that do not exist in the
        // provider's cid table. Keep that explicit value; only legacy entries
        // without one should be derived from cid.
        category: board.category?.trim() || CID_CATEGORY[String(board.cid)] || "other",
      })),
    };
  } catch {
    return null;
  }
}

function writeDisk(file: CatalogueFile): void {
  try {
    const path = cachePath();
    mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    writeFileSync(path, JSON.stringify(file));
  } catch {
    // A read-only home directory should degrade to in-memory caching, not fail.
  }
}

function toBoard(node: RawNode): Board | null {
  const hashid = node.hashid?.trim();
  if (!hashid) return null;
  const cid = String(node.cid ?? "0");
  return {
    hashid,
    name: (node.name ?? "").trim(),
    display: (node.display ?? "").trim(),
    domain: (node.domain ?? "").trim(),
    ...(node.logo?.trim() ? { logo: node.logo.trim() } : {}),
    category: node.category?.trim() || CID_CATEGORY[cid] || "other",
    cid,
  };
}

async function fetchCatalogue(): Promise<Board[]> {
  const key = loadConfig().tophubKey;

  /**
   * With a key, ask upstream directly. Without one, ask api.hotlens.ai, which
   * serves the same free endpoint on its own key. Listing costs no credits
   * either way, so this is not a paid call being absorbed — it is the one
   * endpoint where a paywall would be pure friction.
   */
  const base = key ? "https://api.tophubdata.com" : HOTLENS_FREE_BASE;
  const headers: Record<string, string> = key ? { Authorization: key } : {};

  /**
   * Whole catalogue in one read, when we have no key.
   *
   * Paging it on a cold path measured 90 seconds. The service publishes this
   * blob weekly, so the common case is one request and no wait. Falling through
   * to the paged path keeps the install working if that blob is ever missing.
   */
  if (!key) {
    try {
      const remote = await fetchJson<{ data?: RawNode[] }>(
        `${HOTLENS_FREE_BASE}/v1/catalogue`,
        {},
        20000,
      );
      const nodes = Array.isArray(remote.data) ? remote.data : [];
      const fromBlob = nodes.map(toBoard).filter((b): b is Board => b !== null);
      if (fromBlob.length > 100) return fromBlob;
    } catch {
      /* fall through to paging */
    }
  }

  const boards = new Map<string, Board>();

  /**
   * Fetched eight pages at a time.
   *
   * Serially this is forty round trips, which a first run feels as "the server
   * is hanging". Batching keeps the documented stop condition intact — a batch
   * that contains a short page is the last one — without paying forty latency
   * penalties in a row.
   */
  const BATCH = 4;
  for (let start = 1; start <= MAX_PAGES; start += BATCH) {
    const pages = Array.from(
      { length: Math.min(BATCH, MAX_PAGES - start + 1) },
      (_, i) => start + i,
    );
    const results = await Promise.all(
      pages.map((page) =>
        fetchJson<NodesResponse>(`${base}/nodes?p=${page}`, { headers }, 25000).catch((err) => {
          // One bad page must not discard the pages that did arrive; the caller
          // still gets a usable catalogue rather than nothing.
          return { error: true, msg: err instanceof Error ? err.message : String(err), soft: true } as NodesResponse;
        }),
      ),
    );

    let sawShortPage = false;
    for (const json of results) {
      // Refusals arrive as HTTP 200 with data:{}. Reading `data` as an array
      // would throw "not iterable", which tells the user nothing useful.
      if (json.error) {
        const detail = json.msg ?? `status ${json.status ?? "unknown"}`;
        if (json.status === 100201 || /授权|authoriz/i.test(detail)) {
          throw new Error(
            `The catalogue endpoint rejected the request (${detail}). Check HOTLENS_TOPHUB_KEY, then retry.`,
          );
        }
        if (json.status === 100300) {
          throw new Error(`Aggregator balance is exhausted (${detail}). Top up to list boards.`);
        }
        // A transport failure (timeout, abort) on one page is not a refusal.
        // Skip it: a catalogue missing a page is still worth returning, and a
        // first run that dies on one slow page teaches the user nothing.
        if ((json as { soft?: boolean }).soft) continue;
        throw new Error(`The catalogue endpoint refused the request: ${detail}`);
      }

      const nodes = Array.isArray(json.data) ? json.data : [];
      for (const node of nodes) {
        const board = toBoard(node);
        if (board) boards.set(board.hashid, board);
      }
      // The documented stop condition: a short page means the end.
      if (nodes.length < 100) sawShortPage = true;
    }
    if (sawShortPage) break;
  }

  if (boards.size === 0) {
    throw new Error("The board catalogue came back empty. The upstream layout may have changed.");
  }
  return [...boards.values()];
}

export interface CatalogueResult {
  boards: Board[];
  /** Where the list came from, so callers can say whether it might be stale. */
  source: "memory" | "disk" | "network";
  fetchedAt: string;
}

export async function getBoardCatalogue(options: { refresh?: boolean } = {}): Promise<CatalogueResult> {
  if (!options.refresh) {
    if (memory && Date.now() - memory.fetchedAt <= CACHE_TTL_MS) {
      return {
        boards: memory.boards,
        source: "memory",
        fetchedAt: new Date(memory.fetchedAt).toISOString(),
      };
    }
    const disk = readDisk();
    if (disk) {
      memory = disk;
      return {
        boards: disk.boards,
        source: "disk",
        fetchedAt: new Date(disk.fetchedAt).toISOString(),
      };
    }
  }

  const boards = await fetchCatalogue();
  memory = { fetchedAt: Date.now(), boards };
  writeDisk(memory);
  return { boards, source: "network", fetchedAt: new Date(memory.fetchedAt).toISOString() };
}

export function findBoard(boards: Board[], query: string): Board | undefined {
  const q = query.trim().toLowerCase();
  if (!q) return undefined;
  return (
    boards.find((b) => b.hashid === query.trim()) ??
    boards.find((b) => b.domain.toLowerCase() === q) ??
    boards.find((b) => b.domain.toLowerCase().startsWith(q)) ??
    boards.find((b) => b.name.toLowerCase() === q) ??
    boards.find((b) => b.name.includes(query.trim()))
  );
}
