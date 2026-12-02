import type { Board, HotItem } from "../types.js";
import { loadConfig } from "../config.js";
import { HOTLENS_FREE_BASE, freeBoardByHashid } from "./freeTier.js";
import { fetchJson, makeItem, type SourceAdapter } from "./types.js";

interface RawItem {
  title?: string;
  url?: string;
  description?: string;
  extra?: unknown;
  rank?: number;
  thumbnail?: string;
}

interface TophubResponse {
  error?: boolean;
  status?: number;
  data?: { items?: RawItem[] };
  message?: string;
}

interface FreeTierResponse {
  error?: boolean;
  status?: number;
  msg?: string;
  source?: "api" | "web";
  api_note?: string;
  data?: {
    hashid?: string;
    name?: string;
    display?: string;
    domain?: string;
    items?: RawItem[];
  };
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

/** One board from the aggregator API, on the caller's own key. */
async function viaKey(key: string, hashid: string): Promise<RawItem[]> {
  const json = await fetchJson<TophubResponse>(
    `https://api.tophubdata.com/nodes/${hashid}`,
    { headers: { Authorization: key } },
    12000,
  );
  if (json.error || (json.status && json.status !== 200)) {
    throw new Error(
      `Aggregator returned status ${json.status ?? "unknown"}${json.message ? `: ${json.message}` : ""}`,
    );
  }
  return json.data?.items ?? [];
}

/**
 * One board from the free tier at api.hotlens.ai.
 *
 * No key, no signup. The service spends its own credit at most once per cache
 * window, so a caller asking for the same board twice costs nothing, and asking
 * for a board outside the allowlist gets a 404 that names the limit instead of
 * a silent empty list.
 */
async function viaFreeTier(hashid: string): Promise<RawItem[]> {
  const json = await fetchJson<FreeTierResponse>(
    `${HOTLENS_FREE_BASE}/v1/boards/${hashid}?limit=100`,
    {},
    15000,
  );
  if (json.error || (json.status && json.status !== 200)) {
    const known = freeBoardByHashid(hashid);
    const hint = known
      ? ""
      : " This board is not in the free allowlist; set HOTLENS_TOPHUB_KEY to read it on your own balance.";
    throw new Error(`${json.msg ?? `Free tier returned status ${json.status ?? "unknown"}`}${hint}`);
  }
  return json.data?.items ?? [];
}

export function createTophubAdapter(spec: NodeSpec): SourceAdapter {
  return {
    id: spec.id,
    label: spec.label,
    requiresCookie: false,

    async fetch(limit: number): Promise<HotItem[]> {
      const key = loadConfig().tophubKey;
      let raw: RawItem[];

      if (key) {
        try {
          raw = await viaKey(key, spec.hashid);
        } catch (keyErr) {
          // A key that has run out of credit must not take the board down with
          // it: the free tier serves the same board from the service's balance.
          // Only when both paths fail does the caller hear about it.
          try {
            raw = await viaFreeTier(spec.hashid);
          } catch {
            throw keyErr;
          }
        }
      } else {
        raw = await viaFreeTier(spec.hashid);
      }

      // The upstream returns the whole board whatever depth was asked for.
      // Trimming here would store a 5-item cache for a 50-item board, so a
      // later request for 20 would re-fetch the same board. Depth is applied by
      // the caller, which keeps the full list in cache.
      return raw
        .filter((it) => Boolean(it.title))
        .map((it, i) =>
          makeItem(
            spec.itemPlatform ?? spec.id,
            typeof it.rank === "number" && it.rank > 0 ? it.rank : i + 1,
            String(it.title ?? ""),
            String(it.url ?? ""),
            extraToHeat(it.extra),
            it.description,
            it.thumbnail,
          ),
        );
    },
  };
}

/**
 * Any board in the catalogue, addressed by hashid.
 *
 * Cost depends on where the board lives: allowlisted boards are free through
 * the service, the long tail is one paid call per fetch on the caller's key.
 */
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
 * The three aggregator-only core platforms.
 *
 * Zhihu and Toutiao are in the free allowlist, so they work with no key at all.
 * WeChat 24h is not, so it needs the caller's key.
 */
export const tophubSpecs: NodeSpec[] = [
  { id: "zhihu", label: "Zhihu Hot List", hashid: "mproPpoq6O" },
  { id: "toutiao", label: "Toutiao Hot Board", hashid: "x9ozB4KoXb" },
  { id: "wechat", label: "WeChat 24h Articles", hashid: "WnBe01o371" },
];
