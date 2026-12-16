import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { findBoard, getBoardCatalogue } from "../sources/catalog.js";
import { availablePlatforms, fetchBoard, fetchFromPlatforms } from "../sources/registry.js";
import { snapshotTimes, validCaptureTime } from "../sources/tophub.js";
import {
  FREE_CATEGORIES,
  CATEGORY_LABELS,
  fetchCategorySnapshot,
} from "../sources/freeTier.js";
import { HotLensError } from "../errors.js";
import { findLatestBefore, mergeIntoDay, todayLocal } from "../archive/store.js";
import { SERVICE_BOARDS } from "../archive/fromService.js";
import { loadNewestBriefIndex, observationKey } from "../brief/store.js";
import { PLATFORM_IDS, type HotItem } from "../types.js";
import { responseTimes } from "./captureTime.js";

const platformByBoard = new Map(Object.entries(SERVICE_BOARDS).map(([id, hash]) => [hash, id]));
const briefNote = "English text comes from a local brief uniquely matching platform, exact title, URL, rank and source capture time. Unmatched items keep their original titles.";

const archiveWarning = "Results were not saved to the local archive. Check write access, disk space and that archive and brief directories are separate.";
const publicOption = 'For selected bilingual stories, get_history with source="public_brief" reads a separate edition online. It may use a different capture.';

function reading(items: (HotItem & { board_hashid?: string })[], lang: string, reason?: string) {
  if (lang !== "en") return { items };
  if (reason) return { items, brief_note: reason + " " + publicOption };
  const newest = loadNewestBriefIndex();
  if (!newest) return { items, brief_note: "No local brief is available. " + publicOption };
  let matched = 0;
  const rows = items.map(item => {
    const platform = item.board_hashid ? platformByBoard.get(item.board_hashid) : item.platform;
    const key = observationKey(item);
    const hit = platform && key ? newest.index.get(platform)?.get(key) : undefined;
    if (hit) matched++;
    return hit ? { ...item, title_en: hit.title_en, gloss: hit.gloss, ...(hit.correction ? { correction: hit.correction } : {}) } : item;
  });
  return {
    items: rows,
    brief_date: newest.date,
    brief_note: matched ? briefNote : briefNote + " No matches. " + publicOption,
  };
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
    'Read the latest available rankings across 34 Chinese boards in nine verticals. Free with no account or API key. Choose a category such as "finance", "tech" or "shopping", a platform such as "weibo", or a board from list_boards. Cite each item’s URL, rank and fetched_at. Check warnings and stale flags. Top-level fetched_at is the oldest contributing timestamp and responded_at is the MCP response time. With lang="en", platform, category and board queries can include English text when a local brief matches.',
    {
      category: z
        .enum(FREE_CATEGORIES)
        .optional()
        .describe(
          'A vertical, instead of a platform: "news", "tech", "ent", "community", "shopping", "finance", "government", "newspaper", "general" (mixed boards such as WeChat Official Accounts). government is the National Bureau of Statistics; newspaper returns page headlines from the current edition (front page, editorial) — not a ranking, no heat score. Merges up to three boards by default. Raise `boards` to widen it. Use this when the user asks "what is hot in Chinese tech/finance/e-commerce" rather than naming a site. A board tagged with several verticals is returned under each of them, so `tech` includes the tech stories from WeChat Official Accounts even though that board is primarily mixed.',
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
          "Restrict to one platform. Omit to get all enabled platforms at once. Weibo is the loudest public-opinion signal; Douyin is what people are watching; Baidu is news search; Bilibili is video; Juejin is developer articles; Hacker News is the English-language tech baseline. Zhihu comes through the free tier too -- no account or API key is needed for any of them.",
        ),
      board: z
        .string()
        .optional()
        .describe(
          'A specific board from list_boards, by hashid, exact English label or unique domain, e.g. "ARe1QZ2e7n" for Pinduoduo or "xueqiu.com" for Xueqiu. Read a stored snapshot from the curated catalogue. Each board can have a different capture time.',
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
          'Use "en" for English text when the local brief has the same platform, title, URL, rank and source capture time. Ambiguous matches retain only the original title. No model calls are made.',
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
            snap = await fetchCategorySnapshot(category, undefined, wantBoards);
          } catch (err) {
            warnings.push(
              `snapshot unavailable (${err instanceof Error ? err.message : String(err)}); no successful local snapshot cache is available`,
            );
          }
          if (snap?.warning) warnings.push(snap.warning);
          if (snap?.source === "disk" && snap.boards.length < Math.min(wantBoards, snap.ok)) {
            warnings.push(`Cached snapshot contains ${snap.boards.length} boards. Wider coverage requires a live snapshot.`);
          }
          if (!snap) {
            return errorContent(`No current or cached snapshot is available for "${category}". ${warnings.join("; ")}`);
          }

          const items: (HotItem & { board_hashid: string })[] = [];
          const boardsRead: Array<{ hashid: string; name: string; display: string }> = [];

          if (snap) {
            const usable = snap.boards.flatMap(board => {
              const times = snapshotTimes(board, snap.generated_at);
              if (board.error || (!times && board.items.length > 0)) {
                failed.push(board.hashid);
                warnings.push(`${board.name} ${board.display}: ${board.error || "Missing board collection time"}`);
                return [];
              }
              return times && board.items.length > 0 ? [{ ...board, times }] : [];
            }).slice(0, wantBoards);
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
                  board_hashid: board.hashid,
                  ...board.times,
                  ...(snap.stale === true ? { stale: true } : {}),
                });
              }
            }
          }

          if (items.length === 0) {
            return errorContent(
              `No items came back for "${category}". ${warnings.slice(0, 3).join("; ")}`.trim(),
            );
          }

          const grouped: Record<string, HotItem[]> = {};
          for (const item of items) (grouped[String(item.platform)] ??= []).push(item);
          if (snap.source !== "disk" && !snap.stale) {
            try {
              mergeIntoDay(todayLocal(), grouped, { producedBy: "list_hot_topics", failed });
            } catch {
              warnings.push(archiveWarning);
            }
          }

          return jsonContent({
            category,
            category_label: CATEGORY_LABELS[category],
            boards_read: boardsRead,
            boards_in_vertical: snap ? { attempted: snap.attempted, ok: snap.ok } : undefined,
            snapshot_generated_at: validCaptureTime(snap.generated_at),
            snapshot_source: snap.source,
            stale: snap.stale === true,
            ...responseTimes(items, warnings),
            count: items.length,
            ...reading(items, lang),
          });
        }
        // --- one named board -------------------------------------------------
        if (board) {
          const catalogue = await getBoardCatalogue();
          const found = findBoard(catalogue.boards, board);
          if (!found) {
            return errorContent(
              `No unique board matched "${board}". Call list_boards and select a hashid, or pass one of the core platforms instead: ${availablePlatforms().join(", ")}.`,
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
          const warnings: string[] = [];
          if (result.items.length > 0) {
            try {
              mergeIntoDay(todayLocal(), { [found.domain || found.hashid]: result.items }, {
                producedBy: "list_hot_topics",
              });
            } catch {
              warnings.push(archiveWarning);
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
            ...responseTimes(result.items, warnings),
            cached: result.fromCache,
            count: result.items.length,
            ...reading(result.items.map(item => ({ ...item, board_hashid: found.hashid })), lang),
          });
        }

        // --- everything ------------------------------------------------------
        const platforms = platform ? [platform] : availablePlatforms();
        const outcome = await fetchFromPlatforms(platforms, limit);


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
            outcome.warnings.push(archiveWarning);
          }
        }

        return jsonContent({
          ...responseTimes(outcome.items, outcome.warnings),
          cached: outcome.cached,
          count: outcome.items.length,
          ...reading(outcome.items, lang),
        });
      } catch (err) {
        // Unknown platforms cannot be answered by an archived ranking.
        if (err instanceof HotLensError && err.code === "UNKNOWN_PLATFORM") {
          return errorContent(err.userMessage);
        }

        // A platform archive cannot answer a named board or category request.
        if (category || board) {
          return errorContent(err instanceof Error ? err.message : String(err));
        }

        // Every live source failed. A stale answer beats no answer, as long as
        // it says plainly that it is stale.
        const fallback = findLatestBefore(todayLocal());
        if (fallback) {
          const keys = platform
            ? Object.keys(fallback.platforms).filter((k) => k === platform)
            : Object.keys(fallback.platforms);
          const items = keys.flatMap((k) => fallback.platforms[k]).slice(0, limit)
            .map(item => ({ ...item, stale: true }));
          if (items.length > 0) {
            return jsonContent({
              ...responseTimes(items),
              stale: true,
              archived_date: fallback.date,
              note: `Live sources failed (${err instanceof Error ? err.message : String(err)}). These are from the ${fallback.date} archive, not current. Say so if you use them.`,
              cached: true,
              count: items.length,
              ...reading(items, lang, "The archive fallback returns original titles."),
            });
          }
        }
        return errorContent(err instanceof Error ? err.message : String(err));
      }
    },
  );
}
