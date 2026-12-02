import type { Board, HotItem } from "../types.js";
import { loadConfig } from "../config.js";
import { fetchJson, makeItem, type SourceAdapter } from "./types.js";

interface TophubItem {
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
  data?: {
    hashid?: string;
    name?: string;
    display?: string;
    domain?: string;
    items?: TophubItem[];
  };
  message?: string;
}

/**
 * Paid aggregator node. One adapter per board, because each board is a stable
 * hashid and mixing them into one "platform" would make rank meaningless.
 */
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

export function createTophubAdapter(spec: NodeSpec): SourceAdapter {
  return {
    id: spec.id,
    label: spec.label,
    requiresCookie: false,

    async fetch(limit: number): Promise<HotItem[]> {
      const key = loadConfig().tophubKey;
      if (!key) {
        throw new Error(
          `${spec.label} needs HOTLENS_TOPHUB_KEY. Set it to enable aggregator-only platforms.`,
        );
      }

      const json = await fetchJson<TophubResponse>(
        `https://api.tophubdata.com/nodes/${spec.hashid}`,
        { headers: { Authorization: key } },
        12000,
      );

      if (json.error || (json.status && json.status !== 200)) {
        throw new Error(
          `Aggregator returned status ${json.status ?? "unknown"}${json.message ? `: ${json.message}` : ""}`,
        );
      }

      const items = json.data?.items ?? [];

      // The upstream returns the whole board whatever depth was asked for, and
      // this is the one source that charges per call. Trimming here would store
      // a 5-item cache for a 50-item board, so a later request for 20 would pay
      // for the same board a second time. Depth is applied by the caller, which
      // keeps the full list in cache.
      return items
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
 * Only the boards we cannot reach for free. Weibo, Douyin, Baidu and Bilibili
 * stay on their own endpoints: measured on 2026-12-02 the aggregator's Weibo
 * board was already one refresh behind, and "right now" is the whole product.
 */
/**
 * Any board in the catalogue, addressed by hashid. One paid call per fetch, so
 * the caller decides whether it is worth it.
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

export const tophubSpecs: NodeSpec[] = [
  { id: "zhihu", label: "Zhihu Hot List", hashid: "mproPpoq6O" },
  { id: "toutiao", label: "Toutiao Hot Board", hashid: "x9ozB4KoXb" },
  { id: "wechat", label: "WeChat 24h Articles", hashid: "WnBe01o371" },
];
