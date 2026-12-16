import { z } from "zod";
import type { Board, HotItem } from "../types.js";
import { HOTLENS_FREE_BASE } from "./freeTier.js";
import { fetchJson, makeItem, type SourceAdapter } from "./types.js";

interface RawItem {
  title?: string;
  url?: string;
  description?: string;
  extra?: unknown;
  rank?: number;
  thumbnail?: string;
}

interface SnapshotMetadata {
  source_fetched_at?: string | null;
  stale?: boolean;
  degraded?: boolean;
  availability?: { status?: string; degraded?: boolean };
}

interface FreeTierResponse {
  error?: boolean;
  generated_at?: string;
  status?: number;
  msg?: string;
  availability?: SnapshotMetadata["availability"];
  data?: SnapshotMetadata & { hashid?: string; items?: RawItem[] };
}

interface NodeSpec {
  /** Cache key. Must be unique across every source, so boards use their hashid. */
  id: string;
  label: string;
  hashid: string;
  /**
   * What goes on each item's `platform`. Defaults to id. Boards override it
   * with the domain, because "github.com" reads better than "rYqoXQ8vOD" — and
   * github.com alone would be an unsafe cache key (53 boards share it).
   */
  itemPlatform?: string;
}

function extraToHeat(extra: unknown): string | undefined {
  if (typeof extra === "string") return extra.trim() || undefined;
  if (typeof extra === "number") return String(extra);
  return undefined;
}

/**
 * One board from the free tier at api.hotlens.ai.
 *
 * Public reads use stored snapshots and never trigger an upstream refresh.
 */
async function viaFreeTier(hashid: string) {
  const json = await fetchJson<FreeTierResponse>(
    `${HOTLENS_FREE_BASE}/v1/boards/${hashid}?limit=100`,
    {},
    15000,
  );
  if (json.error || (json.status && json.status !== 200)) {
    throw new Error(json.msg ?? `Free tier returned status ${json.status ?? "unknown"}`);
  }
  if (json.data?.hashid !== undefined && json.data.hashid !== hashid) throw new Error("Board identity mismatch");
  const times = snapshotTimes({ ...json.data, availability: json.availability ?? json.data?.availability }, json.generated_at);
  if (!times) throw new Error("Missing board collection time");
  return { items: json.data?.items ?? [], times };
}

const captureTime = z.string().datetime({ offset: true }).refine(value => Date.parse(value) <= Date.now());

export function validCaptureTime(value: unknown): string | null {
  return captureTime.safeParse(value).data ?? null;
}

/** Older HotLens snapshots carry only an envelope timestamp. Keep that distinction visible. */
export function snapshotTimes(board: SnapshotMetadata, generated: unknown) {
  const source_fetched_at = validCaptureTime(board.source_fetched_at);
  const fetched_at = source_fetched_at ?? validCaptureTime(generated);
  if (!fetched_at) return null;
  return {
    fetched_at,
    source_fetched_at,
    ...(board.stale === true || board.availability?.status === "stale" ? { stale: true } : {}),
    ...(board.degraded === true || board.availability?.degraded === true ? { degraded: true } : {}),
  };
}

export function createTophubAdapter(spec: NodeSpec): SourceAdapter {
  return {
    id: spec.id,
    label: spec.label,
    requiresCookie: false,

    async fetch(limit: number): Promise<HotItem[]> {
      /**
       * Free service only.
       *
       * There used to be a fallback to the caller's own tophubdata key. It is
       * gone: having two ways in meant the second one silently started spending
       * money the moment the first had a hiccup, and a user who was told "this
       * is free" should never be billed because of our outage. If the service
       * is down, the tool reports that it is down.
       */
      const { items, times } = await viaFreeTier(spec.hashid);

      // The upstream returns the whole board whatever depth was asked for.
      // Trimming here would store a 5-item cache for a 50-item board, so a
      // later request for 20 would re-fetch the same board. Depth is applied by
      // the caller, which keeps the full list in cache.
      return items
        .filter((it) => Boolean(it.title))
        .map((it, i) => ({
          ...makeItem(
            spec.itemPlatform ?? spec.id,
            typeof it.rank === "number" && it.rank > 0 ? it.rank : i + 1,
            String(it.title ?? ""),
            String(it.url ?? ""),
            extraToHeat(it.extra),
            it.description,
            it.thumbnail,
          ),
          ...times,
        }));
    },
  };
}

/** Any public board in the catalogue, addressed by hashid. */
export function createBoardAdapter(board: Board): SourceAdapter {
  return createTophubAdapter({
    // The hashid, not the domain: 53 boards live under github.com and 43 under
    // cac.gov.cn, so a domain-keyed cache would serve one board's items for
    // another. The domain still reaches the user, via itemPlatform.
    id: board.hashid,
    label: `${board.name || board.domain} ${board.display}`.trim(),
    hashid: board.hashid,
    itemPlatform: board.domain || board.name || board.hashid,
  });
}

/**
 * The aggregator-only core platforms.
 *
 * Served free from api.hotlens.ai; a key is never required.
 */
export const tophubSpecs: NodeSpec[] = [
  { id: "zhihu", label: "Zhihu Hot List", hashid: "mproPpoq6O" },
];

// Toutiao (x9ozB4KoXb) and WeChat 24h (WnBe01o371) were removed on 2026-12-03:
// both return 404 upstream. Keeping them meant every unqualified call paid two
// guaranteed failures and reported them as warnings, which reads like an outage
// instead of a dead board.
