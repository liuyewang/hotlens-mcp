import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getBoardCatalogue } from "../sources/catalog.js";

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
          "Restrict to one category: news 综合, tech 科技, ent 娱乐, community 社区, shopping 购物, finance 财经, developer 开发者, university 大学, organization 政务, blog 博客, wxmp 微信公众号, epaper 电子报, design 设计, other 其他, widget 小工具, rebang 自建抓取(小红书/拼多多). These are the upstream provider own category names, not the curated verticals. For a vertical such as government or newspaper, call list_hot_topics with that category instead.",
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

        const matches = catalogue.boards.filter((board) => {
          if (category && board.category !== category) return false;
          if (!needle) return true;
          return (
            board.domain.toLowerCase().includes(needle) ||
            board.name.toLowerCase().includes(needle) ||
            board.display.toLowerCase().includes(needle)
          );
        });

        const shown = matches.slice(0, limit);
        const payload = {
          catalogue_fetched_at: catalogue.fetchedAt,
          catalogue_source: catalogue.source,
          total_matching: matches.length,
          total_boards: catalogue.boards.length,
          shown: shown.length,
          note:
            category && matches.length === 0
              ? `No board has category "${category}". Categories here are the upstream provider names (news, tech, ent, epaper, organization, ...). If you meant a vertical such as government or newspaper, call list_hot_topics({category: "${category}"}).`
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
