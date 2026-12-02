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
  /** A core PlatformId, or a domain for a board reached by hashid. */
  id: string;
  label: string;
  hashid: string;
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

      return items
        .filter((it) => Boolean(it.title))
        .slice(0, limit)
        .map((it, i) =>
          makeItem(
            spec.id,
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
    id: board.domain || board.hashid,
    label: `${board.name || board.domain} ${board.display}`.trim(),
    hashid: board.hashid,
  });
}

export const tophubSpecs: NodeSpec[] = [
  { id: "zhihu", label: "Zhihu Hot List", hashid: "mproPpoq6O" },
  { id: "toutiao", label: "Toutiao Hot Board", hashid: "x9ozB4KoXb" },
  { id: "wechat", label: "WeChat 24h Articles", hashid: "WnBe01o371" },
];
