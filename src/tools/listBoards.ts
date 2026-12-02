import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getBoardCatalogue } from "../sources/catalog.js";

const CATEGORIES = [
  "news",
  "tech",
  "entertainment",
  "community",
  "shopping",
  "finance",
  "developer",
  "university",
  "government",
  "blog",
  "wechat",
  "newspaper",
  "design",
  "other",
] as const;

export function registerListBoards(server: McpServer): void {
  server.tool(
    "list_boards",
    "List the Chinese boards available beyond the core platforms: Hupu, Douban, Xueqiu, 36Kr, SSPAI, The Paper and hundreds more, each with the hashid needed to pull it. Free to call — it spends no aggregator credits. Use it when the user wants a niche community (sports, stocks, design, local news) rather than the national hot list, then pass the hashid to list_hot_topics as `board`.",
    {
      category: z
        .enum(CATEGORIES)
        .optional()
        .describe(
          "Restrict to one category. tech = developer and startup sites; finance = stocks and crypto; community = forums like Hupu and Douban; government = official announcements; newspaper = print outlets.",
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
            "Pass a hashid (or its domain) to list_hot_topics as `board`. Each distinct board costs one paid aggregator call; the catalogue itself is free.",
          ...(matches.length > shown.length
            ? { truncation_note: `Showing ${shown.length} of ${matches.length}. Narrow with category or query, or raise limit.` }
            : {}),
          boards: shown.map((board) => ({
            hashid: board.hashid,
            name: board.name,
            display: board.display,
            domain: board.domain,
            category: board.category,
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
