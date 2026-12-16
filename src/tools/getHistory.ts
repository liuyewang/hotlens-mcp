import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { archiveStats, listDays, loadDay, isValidDate, todayLocal } from "../archive/store.js";
import { loadBriefs } from "../brief/store.js";

export function registerGetHistory(server: McpServer): void {
  server.tool(
    "get_history",
    "Read a board as it looked on a past date, from this machine's local archive. This is the only way to see the past: every live source only serves the present, and the archive starts from the day it was first captured, so there is nothing before that. Use it when the user asks what was trending yesterday, or when they want to compare today against an earlier day. Call it with no arguments to find out which dates exist.",
    {
      date: z
        .string()
        .optional()
        .describe('An archived date as YYYY-MM-DD, e.g. "2026-12-01". Omit to list the dates that exist.'),
      platform: z
        .string()
        .optional()
        .describe('Restrict to one platform or board domain, e.g. "weibo" or "bbs.hupu.com".'),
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
          'Output language. "en" returns the English title and a one-sentence gloss for the five core boards (weibo, douyin, baidu, zhihu, bilibili); the brief is generated once a day at capture time, so it exists only for dates the archive ran with a model key configured.',
        ),
    },
    async ({ date, platform, limit, lang }) => {
      const stats = archiveStats();

      if (!date) {
        const dates = listDays();
        const payload = {
          archive: stats,
          available_dates: dates.slice(0, 60),
          total_dates: dates.length,
          note:
            dates.length === 0
              ? "Nothing archived yet. The archive fills one day at a time once `hotlens-archive` runs on a schedule; it cannot be backfilled, because live sources do not serve the past."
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

      const selected = platform ? keys.filter((k) => k === platform || k.includes(platform)) : keys;

      if (selected.length === 0) {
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

      const items = selected.flatMap((k) => day.platforms[k]).slice(0, limit);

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
