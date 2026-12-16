#!/usr/bin/env node
import { reviewAmounts, reviewNames, reviewWeiboMedia, reviewZhihu } from "../brief/review.js";
import { publishBrief } from "./publish.js";
import { loadDotEnv } from "../env.js";
import { availablePlatforms, fetchFromPlatforms } from "../sources/registry.js";
import { archiveStats, loadDay, saveDay, todayLocal } from "./store.js";
import { SERVICE_BOARDS, parseServiceBoard, type ServiceBoardResponse } from "./fromService.js";
import { BRIEF_PLATFORMS, briefBoard } from "../brief/enrich.js";
import { listBriefDates, loadBriefs, observationKey, saveBriefs } from "../brief/store.js";
import { loadConfig } from "../config.js";
import type { HotItem } from "../types.js";

/**
 * Capture one snapshot of every enabled platform and write it to the archive.
 *
 * Intended to run from cron once a day. It writes exactly one file per day, so
 * a failed retry must not discard a previously published board.
 */
/** Read boards from the service. No paid upstream requests. */
async function fetchFromService(limit: number): Promise<{ items: HotItem[]; failed: string[] }> {
  const items: HotItem[] = [];
  const failed: string[] = [];
  const base = (process.env.HOTLENS_FREE_BASE || "https://api.hotlens.ai").replace(/\/+$/, "");

  for (const [id, hashid] of Object.entries(SERVICE_BOARDS)) {
    try {
      const res = await fetch(`${base}/v1/boards/${hashid}?limit=${limit}`, {
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as ServiceBoardResponse;
      const boardItems = parseServiceBoard(id, payload);
      items.push(...boardItems);
      console.log(`[hotlens archive] ${id}: ${boardItems.length} items from the service`);
    } catch (err) {
      failed.push(id);
      console.error(`[hotlens archive] ${id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { items, failed };
}

async function main(): Promise<void> {
  // launchd sets the project cwd for local model settings. KV credentials
  // are resolved only at publication time by publishBrief.
  loadDotEnv();

  /**
   * Two ways in.
   *
   * `--from-api` reads api.hotlens.ai, which serves the watchlist shard out of
   * storage: no upstream call, no credits. That is now the default path for cron,
   * because the old one re-fetched every enabled platform once a day (~¥17.6
   * at 1u a board) to rebuild data the snapshot already held.
   *
   * The direct path is kept for the case the API itself is the thing being
   * tested — running both at once would double-pay for the same boards.
   */
  const fromApi = process.argv.includes("--from-api");
  const startedAt = Date.now();
  const outcome = fromApi
    ? await fetchFromService(50)
    : await fetchFromPlatforms(availablePlatforms(), 50, { deadlineMs: 45_000 });

  if (outcome.items.length === 0) {
    console.error("[hotlens archive] captured nothing — every source failed. Not a success.");
    process.exitCode = 1;
    return;
  }

  const grouped: Record<string, HotItem[]> = {};
  for (const item of outcome.items) {
    const key = String(item.platform);
    (grouped[key] ??= []).push(item);
  }

  const date = todayLocal();
  const existing = loadDay(date);
  const todayBrief = loadBriefs(date);
  const scheduled = existing?.produced_by === "archive-cli"
    ? existing.scheduled_platforms ?? Object.keys(existing.platforms) : [];
  const required = new Set([...scheduled, ...(todayBrief?.boards.map(b => b.platform) ?? [])]);
  for (const id of required) {
    if (!grouped[id]?.length) {
      throw new Error(`Missing ${id} on retry; preserving the existing archive and brief for ${date}.`);
    }
  }

  // Even raw-only retries must retain the evidence for published corrections.
  for (const board of todayBrief?.boards ?? []) {
    const candidates = grouped[board.platform].slice(0, 20);
    for (const item of board.items) {
      if (!item.correction) continue;
      const key = observationKey(item);
      if (!key || candidates.filter(row => observationKey(row) === key).length !== 1 ||
          board.items.filter(row => observationKey(row) === key).length !== 1) {
        throw new Error(`Cannot match corrected ${board.platform} item; preserving the edition for ${date}.`);
      }
    }
  }

  const captured_at = new Date().toISOString();
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  const saveCapture = () => {
    const path = saveDay({ date, captured_at, platforms: grouped, failed: outcome.failed, produced_by: "archive-cli" });
    const counts = Object.entries(grouped).map(([k, v]) => `${k}=${v.length}`).join(" ");
    console.log(
      `[hotlens archive] ${date} → ${path} (${outcome.items.length} items in ${seconds}s) ${counts}` +
        (outcome.failed.length ? ` failed=${outcome.failed.join(",")}` : ""),
    );
  };

  const config = loadConfig();
  const skipBrief = process.argv.includes("--no-brief");
  // Keep the first raw capture even if translation fails. On a same-day retry
  // keep the previous evidence until the candidate brief passes coverage checks.
  const deferCapture = !!todayBrief && !skipBrief && !!config.llm.apiKey;
  if (!deferCapture) saveCapture();
  if (skipBrief) {
    console.log("[hotlens brief] skipped (--no-brief)");
  } else if (!config.llm.apiKey) {
    console.log("[hotlens brief] skipped: HOTLENS_LLM_API_KEY is not set");
  } else {
    const boards = [];
    const briefStart = Date.now();
    const lastDate = listBriefDates().find(d => d < date);
    const prior = todayBrief ?? (lastDate ? loadBriefs(lastDate) : null);
    for (const spec of BRIEF_PLATFORMS) {
      const items = grouped[spec.id];
      if (!items?.length) {
        console.log(`[hotlens brief] ${spec.id}: no items captured, skipped`);
        continue;
      }
      const t0 = Date.now();
      try {
        // 20 per board: enough to characterise the day, few enough that one
        // request stays inside the model's comfort zone.
        const previous = prior?.boards.find(board => board?.platform === spec.id);
        const brief = await briefBoard(spec.id, spec.label, items.slice(0, 20), date, config.llm, previous);
        const action = brief.generated_at === previous?.generated_at ? "reused" : "translated";
        boards.push(brief);
        const wall = ((Date.now() - t0) / 1000).toFixed(1);
        console.log(
          `[hotlens brief] ${spec.id}: ${brief.items.length}/${items.slice(0, 20).length} ${action} in ${wall}s` +
            (brief.missing ? ` (${brief.missing} skipped by the model)` : ""),
        );
      } catch (err) {
        // One board failing must not lose the four that worked.
        console.error(
          `[hotlens brief] ${spec.id}: failed — ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    for (const old of todayBrief?.boards ?? []) {
      const next = boards.find(b => b.platform === old.platform);
      if (!next || next.missing) {
        throw new Error(`Incomplete ${old.platform} translation; preserving the existing archive and brief for ${date}.`);
      }
      for (const item of old.items) {
        if (!item.correction) continue;
        const key = observationKey(item);
        const matches = next.items.filter(row => observationKey(row) === key);
        if (matches.length !== 1) {
          throw new Error(`Missing corrected ${old.platform} reading; preserving the edition for ${date}.`);
        }
        const { title_en, gloss, correction } = item;
        Object.assign(matches[0], { title_en, gloss, correction });
      }
    }
    if (boards.length > 0) {
      if (deferCapture) saveCapture();
      const day = {
        date,
        generated_at: new Date().toISOString(),
        model: config.llm.model,
        boards,
      };
      const ranks = (values: number[]) => values.map(n => "#" + n).join(",") || "-";
      for (const board of boards) {
        const names = reviewNames(board.items);
        if (names.length) console.warn(`[hotlens brief] review ${board.platform} ${date} names=${ranks(names)}`);
        const amounts = reviewAmounts(board.items, board.platform);
        if (amounts.length) console.warn(`[hotlens brief] review ${board.platform} ${date} currency=${ranks(amounts)}`);
      }
      const media = reviewWeiboMedia(boards.find(b => b.platform === "weibo")?.items ?? []);
      if (media.length) console.warn(`[hotlens brief] review weibo ${date} media=${ranks(media)}`);
      const flags = reviewZhihu(boards.find(b => b.platform === "zhihu")?.items ?? []);
      if (flags.question.length || flags.attribution.length) {
        console.warn(`[hotlens brief] review zhihu ${date} question=${ranks(flags.question)} attribution=${ranks(flags.attribution)}`);
      }
      const briefPath = saveBriefs(day);
      const total = boards.reduce((sum, b) => sum + b.items.length, 0);
      const wall = ((Date.now() - briefStart) / 1000).toFixed(1);
      console.log(
        `[hotlens brief] ${total} headlines in ${wall}s → ${briefPath} (${boards.length} boards)`,
      );
      await publishBrief(day);
    } else {
      process.exitCode = 1;
      console.error("[hotlens brief] nothing translated; no brief written for this date.");
    }
  }

  const stats = archiveStats();
  console.log(`[hotlens archive] archive now holds ${stats.days} day(s), ${stats.oldest} → ${stats.newest}`);
}

main().catch((err) => {
  console.error("[hotlens archive] failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
