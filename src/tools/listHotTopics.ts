import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { findBoard, getBoardCatalogue } from "../sources/catalog.js";
import { availablePlatforms, fetchBoard, fetchFromPlatforms } from "../sources/registry.js";
import { HotLensError } from "../errors.js";
import { findLatestBefore, mergeIntoDay, todayLocal } from "../archive/store.js";
import { loadNewestBriefIndex } from "../brief/store.js";
import { PLATFORM_IDS } from "../types.js";

type EnIndex = Map<string, Map<string, { title_en: string; gloss: string }>>;

/**
 * Attach the morning's English reading to live items by exact title.
 *
 * Only a title that is byte-identical gets a translation. Anything else would
 * be guessing which story a gloss belongs to, and a wrong gloss is worse than
 * a missing one — the agent would report a plausible-sounding explanation for
 * the wrong headline.
 */
function attachEnglish<T extends { platform: string; title: string }>(
  items: T[],
  index: EnIndex,
): Array<T & { title_en?: string; gloss?: string }> {
  return items.map((item) => {
    const hit = index.get(item.platform)?.get(item.title);
    return hit ? { ...item, title_en: hit.title_en, gloss: hit.gloss } : item;
  });
}

const errorContent = (message: string) => ({
  isError: true as const,
  content: [{ type: "text" as const, text: message }],
});

const jsonContent = (payload: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
});

export function registerListHotTopics(server: McpServer): void {
  server.tool(
    "list_hot_topics",
    "List what is currently trending on Chinese platforms (Weibo, Douyin, Baidu, Bilibili, Juejin, Zhihu, Toutiao, WeChat 24h) or Hacker News. Call this when the user asks what China is talking about right now, or when you need raw trending titles before explaining them with explain_topic. Pass lang=\"en\" when the user wants English: it attaches an English headline and a one-sentence gloss to every item the daily brief already covered, at no extra cost and without a model call. Omit every filter to get every source this install has enabled at once.",
    {
      platform: z
        .enum(PLATFORM_IDS)
        .optional()
        .describe(
          "Restrict to one platform. Omit to get all enabled platforms at once. Weibo is the loudest public-opinion signal; Douyin is what people are watching; Baidu is news search; Bilibili is video; Juejin is developer articles; Hacker News is the English-language tech baseline. Zhihu (long-form opinion, entries carry a `summary`), Toutiao (mass-market news) and WeChat (closed ecosystem) are only present when this install has an aggregator key — if one is refused, tell the user it needs HOTLENS_TOPHUB_KEY rather than that the platform does not exist.",
        ),
      board: z
        .string()
        .optional()
        .describe(
          'A specific board from list_boards, by hashid or domain, e.g. "bbs.hupu.com" for Hupu or "xueqiu.com" for Xueqiu. Use this for the long-tail boards that have no free endpoint. Each distinct board costs one paid aggregator call, so do not sweep them.',
        ),
      limit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .default(20)
        .describe("How many items per platform or board, 1-50. Default 20."),
      lang: z
        .enum(["zh", "en"])
        .default("zh")
        .describe(
          'Add "en" to attach title_en and a one-sentence gloss to every item that the morning brief already covered, matched by exact title. Costs nothing extra and never calls a model. Items the brief did not see come back without those fields — read them as untranslated, not as failures.',
        ),
    },
    async ({ platform, board, limit, lang }) => {
      try {
        if (board) {
          const catalogue = await getBoardCatalogue();
          const found = findBoard(catalogue.boards, board);
          if (!found) {
            return errorContent(
              `No board matched "${board}". Call list_boards to see which boards exist, or pass one of the core platforms instead: ${availablePlatforms().join(", ")}.`,
            );
          }
          // A board that fails must not fall back to yesterday's *other*
          // platforms: the user asked for Hupu, not a consolation Weibo list.
          let result;
          try {
            result = await fetchBoard(found, limit);
          } catch (boardErr) {
            return errorContent(
              `That board could not be fetched: ${boardErr instanceof Error ? boardErr.message : String(boardErr)}. Nothing else was substituted, because a different board is not an answer.`,
            );
          }
          if (result.items.length > 0) {
            // Archiving is a side effect of reading, never a reason to fail.
            try {
              mergeIntoDay(todayLocal(), { [found.domain || found.hashid]: result.items }, {
                producedBy: "list_hot_topics",
              });
            } catch {
              /* a full disk should not cost the caller their answer */
            }
          }
          return jsonContent({
            board: {
              hashid: found.hashid,
              name: found.name,
              display: found.display,
              domain: found.domain,
              category: found.category,
            },
            fetched_at: new Date().toISOString(),
            cached: result.fromCache,
            count: result.items.length,
            warnings: [],
            items: result.items,
          });
        }

        const platforms = platform ? [platform] : availablePlatforms();
        const outcome = await fetchFromPlatforms(platforms, limit);

        // Loaded once per call, and only when asked for: the brief is a file
        // read, but there is no reason to pay it on every Chinese request.
        const newest = lang === "en" ? loadNewestBriefIndex() : null;

        if (outcome.items.length > 0) {
          const grouped: Record<string, typeof outcome.items> = {};
          for (const item of outcome.items) {
            (grouped[String(item.platform)] ??= []).push(item);
          }
          try {
            mergeIntoDay(todayLocal(), grouped, {
              producedBy: "list_hot_topics",
              failed: outcome.failed,
            });
          } catch {
            /* archiving must never break the read */
          }
        }

        return jsonContent({
          fetched_at: new Date().toISOString(),
          cached: outcome.cached,
          count: outcome.items.length,
          warnings: outcome.warnings,
          ...(lang === "en" && newest
            ? { brief_date: newest.date, brief_note: "title_en and gloss come from that morning's capture, matched by exact title. Items without them were not covered by the brief." }
            : {}),
          items: lang === "en" && newest ? attachEnglish(outcome.items, newest.index) : outcome.items,
        });
      } catch (err) {
        // A configuration mistake must never be papered over with old data: if
        // the user asked for a platform that needs a key, telling them about the
        // key is the whole answer. Only a genuine fetch failure earns a fallback.
        if (
          err instanceof HotLensError &&
          (err.code === "PLATFORM_NEEDS_KEY" || err.code === "UNKNOWN_PLATFORM")
        ) {
          return errorContent(err.userMessage);
        }

        // Every live source failed. A stale answer beats no answer, as long as
        // it says plainly that it is stale.
        const fallback = findLatestBefore(todayLocal());
        if (fallback) {
          const keys = platform ? Object.keys(fallback.platforms).filter((k) => k === platform) : Object.keys(fallback.platforms);
          const items = keys.flatMap((k) => fallback.platforms[k]).slice(0, limit);
          if (items.length > 0) {
            return jsonContent({
              fetched_at: fallback.captured_at,
              stale: true,
              archived_date: fallback.date,
              note: `Live sources failed (${err instanceof Error ? err.message : String(err)}). These are from the ${fallback.date} archive, not current. Say so if you use them.`,
              cached: true,
              count: items.length,
              warnings: [],
              items,
            });
          }
        }
        return errorContent(err instanceof Error ? err.message : String(err));
      }
    },
  );
}
