import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { findBoard, getBoardCatalogue } from "../sources/catalog.js";
import { availablePlatforms, fetchBoard, fetchFromPlatforms } from "../sources/registry.js";
import {
  FREE_CATEGORIES,
  CATEGORY_LABELS,
  boardsInCategory,
  fetchCategorySnapshot,
} from "../sources/freeTier.js";
import { HotLensError } from "../errors.js";
import { findLatestBefore, mergeIntoDay, todayLocal } from "../archive/store.js";
import { BRIEF_PLATFORMS } from "../brief/enrich.js";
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
    "List what is trending in China right now. Free: no API key, no signup, no quota. Covers 34 boards in nine verticals (news, tech, ent, community, shopping, finance, government, newspaper, general), kept fresh by real-time upstream webhook pushes with a twice-daily snapshot as the floor. Call `list_hot_topics({category:\"finance\"})` for markets, `{category:\"shopping\"}` for what is actually selling on Taobao/Pinduoduo, `{category:\"tech\"}` for 36kr/虎嗅/掘金, or `{category:\"ent\"}` for Bilibili/Douyin/豆瓣电影. Pass lang=\"en\" to attach an English headline and one-sentence gloss from the daily brief, at no cost and with no model call.",
    {
      category: z
        .enum(FREE_CATEGORIES)
        .optional()
        .describe(
          'A vertical, instead of a platform: "news", "tech", "ent", "community", "shopping", "finance", "government", "newspaper", "general" (mixed boards such as WeChat Official Accounts). government is the National Bureau of Statistics; newspaper returns page headlines from the current edition (front page, editorial) — not a ranking, no heat score. Returns every board in that vertical merged, three by default -- raise `boards` to widen it. Use this when the user asks "what is hot in Chinese tech/finance/e-commerce" rather than naming a site. A board tagged with several verticals is returned under each of them, so `tech` includes the tech stories from WeChat Official Accounts even though that board is primarily mixed.',
        ),
      boards: z
        .number()
        .int()
        .min(1)
        .max(12)
        .optional()
        .describe(
          "How many boards to merge when using `category`. Default 3. The vertical is published as one snapshot, so raising this costs nothing extra -- 8 gives a broad read of the vertical without drowning the context window.",
        ),
      platform: z
        .enum(PLATFORM_IDS)
        .optional()
        .describe(
          "Restrict to one platform. Omit to get all enabled platforms at once. Weibo is the loudest public-opinion signal; Douyin is what people are watching; Baidu is news search; Bilibili is video; Juejin is developer articles; Hacker News is the English-language tech baseline. Zhihu comes through the free tier too -- no key needed for any of them.",
        ),
      board: z
        .string()
        .optional()
        .describe(
          'A specific board from list_boards, by hashid or domain, e.g. "bbs.hupu.com" for Hupu or "xueqiu.com" for Xueqiu. Any board in the catalogue works with no key: the service publishes a full snapshot twice a day and serves it free.',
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
    async ({ category, boards: wantBoardsArg, platform, board, limit, lang }) => {
      const wantBoards = wantBoardsArg ?? 3;
      try {
        if (category && board) {
          return errorContent(
            `Pass either category or board, not both. "${category}" would expand to several boards while "${board}" names one.`,
          );
        }

        // --- one vertical ----------------------------------------------------
        if (category) {
          // Read the published snapshot for the vertical: one request, every
          // board, already fetched by the publisher. This is why `boards` can go
          // past three -- the old cap existed because each board was a separate
          // upstream call, not because more boards were uninteresting.
          let snap: Awaited<ReturnType<typeof fetchCategorySnapshot>> | null = null;
          const warnings: string[] = [];
          const failed: string[] = [];

          try {
            snap = await fetchCategorySnapshot(category);
          } catch (err) {
            warnings.push(
              `snapshot unavailable (${err instanceof Error ? err.message : String(err)}); fell back to the curated boards`,
            );
          }

          const items: HotItem[] = [];
          const boardsRead: Array<{ hashid: string; name: string; display: string }> = [];

          if (snap) {
            const usable = snap.boards.filter((b) => !b.error && b.items.length > 0).slice(0, wantBoards);
            for (const board of snap.boards) {
              if (board.error) {
                failed.push(board.hashid);
                warnings.push(`${board.name} ${board.display}: ${board.error}`);
              }
            }
            /**
             * Interleave, do not append.
             *
             * Appending board by board means the first board fills the whole
             * `limit`: a finance query came back as nine US-credit-card posts
             * before it reached Xueqiu at all. Taking rank 1 from every board,
             * then rank 2, gives a sample of the vertical instead of a sample of
             * its first entry.
             */
            for (const board of usable) {
              boardsRead.push({ hashid: board.hashid, name: board.name, display: board.display });
            }
            const depth = Math.max(0, ...usable.map((b) => Math.min(b.items.length, limit)));
            for (let rankIndex = 0; rankIndex < depth; rankIndex++) {
              for (const board of usable) {
                const item = board.items[rankIndex];
                if (!item) continue;
                items.push({
                  rank: item.rank,
                  title: item.title,
                  url: item.url,
                  ...(item.extra ? { heat: item.extra } : {}),
                  ...(item.description ? { summary: item.description } : {}),
                  ...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
                  platform: board.domain,
                  fetched_at: snap.generated_at,
                });
              }
            }
          }

          // The curated fallback still exists for the window before a snapshot
          // is published, or when its payload is unreadable.
          if (!snap) {
            const boards = boardsInCategory(category, wantBoards);
            if (boards.length === 0) {
              return errorContent(
                `No boards in "${category}". Available verticals: ${FREE_CATEGORIES.join(", ")}.`,
              );
            }
            const settled = await Promise.allSettled(boards.map((b) => fetchBoard(asBoard(b), limit)));
            settled.forEach((result, i) => {
              if (result.status === "fulfilled") {
                items.push(...result.value.items);
                boardsRead.push({ hashid: boards[i].hashid, name: boards[i].name, display: boards[i].display });
              } else {
                const why = result.reason instanceof Error ? result.reason.message : String(result.reason);
                warnings.push(`${boards[i].name} ${boards[i].display}: ${why}`);
                failed.push(boards[i].hashid);
              }
            });
          }

          if (items.length === 0) {
            return errorContent(
              `No items came back for "${category}". ${warnings.slice(0, 3).join("; ")}`.trim(),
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
            boards_read: boardsRead,
            boards_in_vertical: snap ? { attempted: snap.attempted, ok: snap.ok } : undefined,
            snapshot_generated_at: snap?.generated_at,
            fetched_at: new Date().toISOString(),
            count: items.length,
            warnings,
            ...(lang === "en" && newest
              ? {
                  brief_date: newest.date,
                  brief_note: `title_en and gloss come from that morning's capture, matched by exact title. That capture covers ${BRIEF_PLATFORMS.map((b) => b.id).join(", ")} only — a ${category} query is outside it, so zero hits here is expected, not a failure. For English on any other board, call explain_topic with a title.`,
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
