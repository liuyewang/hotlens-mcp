import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Board } from "../types.js";
import { HOTLENS_FREE_BASE } from "../sources/freeTier.js";
import { getBoardCatalogue } from "../sources/catalog.js";

/**
 * Verticals that exist only in our own taxonomy — the upstream catalogue has no
 * such category, so filtering the full 4,000-board list by them finds nothing
 * even though the service does publish boards there. Resolved against the
 * service's curated list instead of returning an empty page.
 */
const CURATED_ONLY = new Set(["government", "newspaper", "general"]);

type CuratedBoard = Board;

async function curatedBoards(category: string): Promise<Board[] | null> {
  try {
    // /v1/categories, not /v1/catalogue: the catalogue parses the full 4,000
    // board blob on a cold isolate and regularly takes six seconds, which a
    // tool call cannot absorb.
    const res = await fetch(`${HOTLENS_FREE_BASE}/v1/categories`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      categories?: Record<string, { boards?: Array<Omit<Board, "cid">> }>;
    };
    const bucket = body.categories?.[category];
    if (!bucket?.boards?.length) return null;
    return bucket.boards.map((b) => ({ ...b, cid: "-1" }));
  } catch {
    // A curated lookup is an improvement, not a requirement: fall through to
    // the normal answer rather than failing the call on a network blip.
    return null;
  }
}

/**
 * The provider's own category names, taken from the cid table it publishes
 * alongside /nodes. Kept verbatim so that someone reading the upstream docs
 * and someone calling this tool use the same words.
 */
const CATEGORIES = [
  "news",
  "tech",
  "ent",
  "community",
  "shopping",
  "finance",
  "developer",
  "university",
  "organization",
  "blog",
  "wxmp",
  "epaper",
  "design",
  "other",
  "widget",
  // Not a tophub category: the boards we scrape ourselves. Listed here so one
  // filter reaches everything, rather than making callers know which
  // vertical came from which source.
  "rebang",
  // Curated verticals that are not upstream category names. Accepted here so a
  // caller filtering by the same word they use for list_hot_topics gets boards
  // back instead of a validation error naming seventeen other options.
  "government",
  "newspaper",
  // Mixed boards — WeChat official accounts, Weibo hot search, Xiaohongshu.
  // These also carry concrete vertical tags, but their primary is `general`
  // ("what's broadly hot"), so filtering by it returns the mixed set.
  "general",
] as const;

export function registerListBoards(server: McpServer): void {
  server.tool(
    "list_boards",
    "List every Chinese board this server can read — Hupu, Douban, Xueqiu, 36Kr, SSPAI, The Paper, Xiaohongshu, Pinduoduo and about four thousand more — each with the hashid needed to pull it. Free: no key, no signup, no charge. Use it when the user wants a niche community (sports, stocks, design, local news, e-commerce) rather than the national hot list, then pass the hashid to list_hot_topics as `board`.",
    {
      category: z
        .enum(CATEGORIES)
        .optional()
        .describe(
          "Restrict to one category: news 综合, tech 科技, ent 娱乐, community 社区, shopping 购物, finance 财经, developer 开发者, university 大学, organization 政务, blog 博客, wxmp 微信公众号, epaper 电子报, design 设计, other 其他, widget 小工具, rebang 自建抓取(小红书/拼多多). These are the upstream provider own category names, not the curated verticals. Verticals such as government or newspaper are also accepted here, and list_hot_topics reads them directly.",
        ),
      query: z
        .string()
        .optional()
        .describe('Filter by site name or domain, e.g. "虎扑", "hupu", "xueqiu" or "36kr".'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(200)
        .default(40)
        .describe("How many boards to return, 1-200. Default 40."),
      refresh: z
        .boolean()
        .default(false)
        .describe("Force a re-download of the catalogue. Cached for 7 days otherwise."),
    },
    async ({ category, query, limit, refresh }) => {
      try {
        const catalogue = await getBoardCatalogue({ refresh });
        const needle = query?.trim().toLowerCase();

        let matches = catalogue.boards.filter((board) => {
          if (category && board.category !== category) return false;
          if (!needle) return true;
          return (
            board.domain.toLowerCase().includes(needle) ||
            board.name.toLowerCase().includes(needle) ||
            board.display.toLowerCase().includes(needle)
          );
        });

        let resolvedFrom: "catalogue" | "curated" = "catalogue";
        if (category && matches.length === 0 && CURATED_ONLY.has(category)) {
          const curated = await curatedBoards(category);
          if (curated?.length) {
            matches = curated;
            resolvedFrom = "curated";
          }
        }

        const shown = matches.slice(0, limit);
        const payload = {
          catalogue_fetched_at: catalogue.fetchedAt,
          catalogue_source: catalogue.source,
          total_matching: matches.length,
          total_boards: catalogue.boards.length,
          shown: shown.length,
          ...(resolvedFrom === "curated" ? { category_resolved_from: "curated" } : {}),
          note:
            category && matches.length === 0
              ? `No board has category "${category}". Most categories here are the upstream provider names (news, tech, ent, epaper, organization, ...); the curated verticals government, newspaper and general are resolved separately and came back empty too.`
              : "Pass a hashid (or its domain) to list_hot_topics as `board`. Every board here is served from our own snapshot: no key, no quota, nothing billed to you.",
          ...(matches.length > shown.length
            ? { truncation_note: `Showing ${shown.length} of ${matches.length}. Narrow with category or query, or raise limit.` }
            : {}),
          boards: shown.map((board) => ({
            hashid: board.hashid,
            name: board.name,
            display: board.display,
            domain: board.domain,
            category: board.category,
            ...(board.logo ? { logo: board.logo } : {}),
          })),
        };

        return {
          content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
        };
      } catch (err) {
        return {
          isError: true as const,
          content: [
            {
              type: "text" as const,
              text: err instanceof Error ? err.message : String(err),
            },
          ],
        };
      }
    },
  );
}
