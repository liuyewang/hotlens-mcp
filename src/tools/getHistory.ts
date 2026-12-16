import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { archiveStats, listDays, loadDay, isValidDate, todayLocal } from "../archive/store.js";
import { publicBrief } from "../brief/public.js";
import { loadBriefs } from "../brief/store.js";

export function registerGetHistory(server: McpServer): void {
  server.tool(
    "get_history",
    'Browse local history or use source="public_brief" for free English headlines, original Chinese titles, ranks and source links from HotLens. No account or model key needed. Omit the date for the latest public edition or to list local dates.',
    {
      source: z.enum(["local", "public_brief"]).default("local")
        .describe("Local reads stay offline. Public mode requests the latest or dated brief from api.hotlens.ai and always includes both languages."),
      story_url: z.string().max(300).optional()
        .describe('With source="public_brief", pass a HotLens story link or single-story JSON URL to read only that citation.'),
      date: z
        .string()
        .optional()
        .describe('An archived date as YYYY-MM-DD, e.g. "2026-12-01". Omit for the latest public edition or a list of local dates.'),
      platform: z
        .string()
        .optional()
        .describe('Filter by platform ID, e.g. "weibo". Local original-language history also accepts a domain or exact board hashid.'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(200)
        .default(30)
        .describe("How many items to return, 1-200. Default 30."),
      lang: z
        .enum(["zh", "en"])
        .default("zh")
        .describe(
          'Local only. "en" reads a previously generated local brief. Public briefs are bilingual.',
        ),
    },
    async ({ source, date, platform, limit, lang, story_url }) => {
      if (source === "public_brief") return publicBrief(date, platform, limit, story_url);
      if (story_url !== undefined) {
        return { isError: true as const, content: [{ type: "text" as const, text: 'Use source="public_brief" with story_url.' }] };
      }
      const stats = archiveStats();

      if (!date) {
        const dates = listDays();
        const payload = {
          archive: stats,
          available_dates: dates.slice(0, 60),
          total_dates: dates.length,
          note:
            dates.length === 0
              ? "No local snapshots yet. To read the latest bilingual edition online, call get_history with source=public_brief."
              : "Pass one of these dates to read that day. Snapshots begin at the first day archiving ran — earlier dates will never appear.",
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }] };
      }

      if (!isValidDate(date)) {
        return {
          isError: true as const,
          content: [{ type: "text" as const, text: `"${date}" is not a valid YYYY-MM-DD date.` }],
        };
      }

      const day = loadDay(date);
      if (!day) {
        return {
          isError: true as const,
          content: [
            {
              type: "text" as const,
              text: `Nothing archived for ${date}. Archived dates: ${listDays().slice(0, 20).join(", ") || "none"}. Today is ${todayLocal()}; the archive cannot be backfilled before the day it started.`,
            },
          ],
        };
      }

      const keys = Object.keys(day.platforms);

      // English lives in a separate file, on purpose: it is a derived reading,
      // and mixing it into the snapshot would mean the evidence could no longer
      // be read without it.
      if (lang === "en") {
        const brief = loadBriefs(date);
        if (!brief) {
          return {
            isError: true as const,
            content: [
              {
                type: "text" as const,
                text: `No English brief for ${date}. The snapshot exists, but translation needs a model key when the archive runs, and cannot be produced afterwards without the original items. Dates with a brief: ${listDays().filter((d) => loadBriefs(d)).slice(0, 20).join(", ") || "none"}. Re-run with lang="zh" to read the original snapshot.`,
              },
            ],
          };
        }

        const boards = platform ? brief.boards.filter((b) => b.platform === platform || b.platform_en.toLowerCase().includes(platform.toLowerCase())) : brief.boards;
        if (boards.length === 0) {
          return {
            isError: true as const,
            content: [
              {
                type: "text" as const,
                text: `No English brief matching "${platform}" on ${date}. Translated boards that day: ${brief.boards.map((b) => b.platform).join(", ")}.`,
              },
            ],
          };
        }

        const items = boards
          .flatMap((b) => b.items.map((item) => ({ board: b.platform, ...item })))
          .slice(0, limit);

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  date: brief.date,
                  generated_at: brief.generated_at,
                  model: brief.model,
                  count: items.length,
                  boards_in_brief: Object.fromEntries(boards.map((b) => [b.platform, b.items.length])),
                  note: "The English text is AI-generated from the headline and any available excerpt. Use source_fetched_at for the ranking time when available. The brief generation time is separate.",
                  items,
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      const matchingBoard = platform
        ? keys.flatMap(k => day.platforms[k].filter(row => row.board_hashid === platform))
        : [];
      const selected = platform ? keys.filter(k => k.includes(platform)) : keys;

      if (!matchingBoard.length && !selected.length) {
        return {
          isError: true as const,
          content: [
            {
              type: "text" as const,
              text: `No platform matching "${platform}" in the ${date} snapshot. That day holds: ${keys.join(", ")}.`,
            },
          ],
        };
      }

      const items = (matchingBoard.length ? matchingBoard : selected.flatMap(k => day.platforms[k])).slice(0, limit);

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                date: day.date,
                captured_at: day.captured_at,
                produced_by: day.produced_by ?? "unknown",
                count: items.length,
                platforms_in_snapshot: Object.fromEntries(
                  keys.map((k) => [k, day.platforms[k].length]),
                ),
                ...(day.failed?.length ? { failed_that_day: day.failed } : {}),
                items,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );
}
