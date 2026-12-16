import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { boardMetadata, getBoardCatalogue } from "../sources/catalog.js";
import { FREE_CATEGORIES } from "../sources/freeTier.js";

/**
 * Narrow curated-board aliases for romanized names the wire catalogue does not
 * carry. Listed only where the board's own name/domain/display give no
 * romanized hook; this is not a general alias system and does not touch the
 * upstream directory.
 */
const BOARD_ALIASES: Record<string, readonly string[]> = {
  ARe1QZ2e7n: ["pinduoduo", "pdd"],
};

export function registerListBoards(server: McpServer): void {
  server.tool(
    "list_boards",
    "List the 34 Chinese boards this server can read, across nine verticals (news, tech, ent, community, shopping, finance, government, newspaper, general), each with the hashid needed to pull it. Free: no account, no API key, no per-user quota. Use it when the user wants a specific site or niche rather than the national hot list, then pass the hashid to list_hot_topics as `board`.",
    {
      category: z
        .enum(FREE_CATEGORIES)
        .optional()
        .describe(
          "Restrict to one of the nine curated verticals: news, tech, ent, community, shopping, finance, government, newspaper, general.",
        ),
      query: z
        .string()
        .optional()
        .describe('Filter by English label, site name, hashid, or domain, e.g. "拼多多", "pinduoduo" or "xueqiu".'),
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
          const { label, groups } = boardMetadata(board);
          if (category && !groups.includes(category)) return false;
          if (!needle) return true;
          return (
            label?.toLowerCase().includes(needle) ||
            board.hashid.toLowerCase() === needle ||
            board.domain.toLowerCase().includes(needle) ||
            board.name.toLowerCase().includes(needle) ||
            board.display.toLowerCase().includes(needle) ||
            (BOARD_ALIASES[board.hashid] ?? []).includes(needle)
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
              ? `No board matches these filters in category "${category}". The curated set uses the nine verticals listed above.`
              : "Pass a hashid (or a unique domain) to list_hot_topics as `board`. Every board here is served from our own snapshot: no account, no API key, no per-user quota, nothing billed to you.",
          ...(matches.length > shown.length
            ? { truncation_note: `Showing ${shown.length} of ${matches.length}. Narrow with category or query, or raise limit.` }
            : {}),
          boards: shown.map((board) => ({
            hashid: board.hashid,
            ...boardMetadata(board),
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
