import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { findBoard, getBoardCatalogue } from "../sources/catalog.js";
import { availablePlatforms, fetchBoard, fetchFromPlatforms } from "../sources/registry.js";
import { FREE_CATEGORIES, CATEGORY_LABELS, boardsInCategory } from "../sources/freeTier.js";
import { HotLensError } from "../errors.js";
import { findLatestBefore, mergeIntoDay, todayLocal } from "../archive/store.js";
import { loadNewestBriefIndex } from "../brief/store.js";
import { PLATFORM_IDS, type Board, type HotItem } from "../types.js";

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

/**
 * Free boards need a full `Board` to reuse the shared cache key, but only four
 * fields are actually read. `cid` is carried as an empty string rather than
 * guessed, so nothing downstream mistakes it for a real category id.
 */
function asBoard(free: { hashid: string; name: string; display: string; domain: string; category: string }): Board {
  return { hashid: free.hashid, name: free.name, display: free.display, domain: free.domain, category: free.category, cid: "" };
}

export function registerListHotTopics(server: McpServer): void {
  server.tool(
    "list_hot_topics",
    "List what is trending in China right now. Works with no API key and no signup: seven verticals (news, tech, finance, shopping, developer, community, entertainment) are served free from api.hotlens.ai, and six platforms are fetched directly from their own endpoints. Call `list_hot_topics({category:\"finance\"})` for markets, `{category:\"shopping\"}` for what is actually selling on JD/Taobao/Pinduoduo, or `{category:\"tech\"}` for 36kr/IT之家/少数派. Pass lang=\"en\" to attach an English headline and one-sentence gloss from the daily brief, at no cost and with no model call.",
    {
      category: z
        .enum(FREE_CATEGORIES)
        .optional()
        .describe(
          'A vertical, instead of a platform: "news", "tech", "finance", "shopping", "developer", "community", "entertainment". Returns the top three boards in that vertical, merged. Use this when the user asks "what is hot in Chinese tech/finance/e-commerce" rather than naming a site.',
        ),
      platform: z
        .enum(PLATFORM_IDS)
        .optional()
        .describe(
          "Restrict to one platform. Omit to get all enabled platforms at once. Weibo is the loudest public-opinion signal; Douyin is what people are watching; Baidu is news search; Bilibili is video; Juejin is developer articles; Hacker News is the English-language tech baseline; Zhihu and Toutiao come through the free tier, no key needed. WeChat 24h is closed and needs the caller's own aggregator key.",
        ),
      board: z
        .string()
        .optional()
        .describe(
          'A specific board from list_boards, by hashid or domain, e.g. "bbs.hupu.com" for Hupu or "xueqiu.com" for Xueqiu. Boards in the free allowlist cost nothing; the long tail costs one aggregator call on your own key.',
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
          'Add "en" to attach title_en and a one-sentence gloss to every item the morning brief already covered, matched by exact title. Costs nothing extra and never calls a model. Items the brief did not see come back without those fields — read them as untranslated, not as failures.',
        ),
    },
    async ({ category, platform, board, limit, lang }) => {
      try {
        if (category && board) {
          return errorContent(
            `Pass either category or board, not both. "${category}" would expand to several boards while "${board}" names one.`,
          );
        }

        // --- one vertical ----------------------------------------------------
        if (category) {
          const boards = boardsInCategory(category, 3);
          if (boards.length === 0) {
            return errorContent(
              `No free boards in "${category}". Available verticals: ${FREE_CATEGORIES.join(", ")}.`,
            );
          }

          const settled = await Promise.allSettled(boards.map((b) => fetchBoard(asBoard(b), limit)));
          const items: HotItem[] = [];
          const warnings: string[] = [];
          const failed: string[] = [];

          settled.forEach((result, i) => {
            if (result.status === "fulfilled") {
              items.push(...result.value.items);
            } else {
              const why = result.reason instanceof Error ? result.reason.message : String(result.reason);
              warnings.push(`${boards[i].name} ${boards[i].display}: ${why}`);
              failed.push(boards[i].hashid);
            }
          });

          if (items.length === 0) {
            return errorContent(
              `Every board in "${category}" failed: ${warnings.join("; ")}. Nothing was substituted, because a different vertical is not an answer.`,
            );
          }

          const grouped: Record<string, HotItem[]> = {};
          for (const item of items) (grouped[String(item.platform)] ??= []).push(item);
          try {
            mergeIntoDay(todayLocal(), grouped, { producedBy: "list_hot_topics", failed });
          } catch {
            /* archiving must never break the read */
          }

          const newest = lang === "en" ? loadNewestBriefIndex() : null;
          return jsonContent({
            category,
            category_label: CATEGORY_LABELS[category],
            boards_read: boards.map((b) => ({ hashid: b.hashid, name: b.name, display: b.display })),
            fetched_at: new Date().toISOString(),
            count: items.length,
            warnings,
            ...(lang === "en" && newest
              ? {
                  brief_date: newest.date,
                  brief_note:
                    "title_en and gloss come from that morning's capture, matched by exact title. Items without them were not covered by the brief.",
                }
              : {}),
            items: lang === "en" && newest ? attachEnglish(items, newest.index) : items,
          });
        }

        // --- one named board -------------------------------------------------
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

        // --- everything ------------------------------------------------------
        const platforms = platform ? [platform] : availablePlatforms();
        const outcome = await fetchFromPlatforms(platforms, limit);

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
            ? {
                brief_date: newest.date,
                brief_note:
                  "title_en and gloss come from that morning's capture, matched by exact title. Items without them were not covered by the brief.",
              }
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
          const keys = platform
            ? Object.keys(fallback.platforms).filter((k) => k === platform)
            : Object.keys(fallback.platforms);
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
