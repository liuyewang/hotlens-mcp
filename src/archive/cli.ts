#!/usr/bin/env node
import { loadDotEnv } from "../env.js";
import { availablePlatforms, fetchFromPlatforms } from "../sources/registry.js";
import { archiveStats, saveDay, todayLocal } from "./store.js";
import type { HotItem } from "../types.js";

/**
 * Capture one snapshot of every enabled platform and write it to the archive.
 *
 * Intended to run from cron once a day. It writes exactly one file per day, so
 * running it twice simply overwrites today's snapshot with a fresher one.
 */
async function main(): Promise<void> {
  // A cron job's working directory is not necessarily the project, so the .env
  // next to the installed package is what gets read.
  loadDotEnv();

  const platforms = availablePlatforms();
  const startedAt = Date.now();

  // A cron job is not a chat turn: nobody is waiting, so give slow sources room
  // instead of cutting them off at the interactive deadline.
  const outcome = await fetchFromPlatforms(platforms, 50, { deadlineMs: 45_000 });

  const grouped: Record<string, HotItem[]> = {};
  for (const item of outcome.items) {
    const key = String(item.platform);
    (grouped[key] ??= []).push(item);
  }

  const date = todayLocal();
  const path = saveDay({
    date,
    captured_at: new Date().toISOString(),
    platforms: grouped,
    failed: outcome.failed,
    produced_by: "archive-cli",
  });

  const counts = Object.entries(grouped)
    .map(([k, v]) => `${k}=${v.length}`)
    .join(" ");
  const secs = ((Date.now() - startedAt) / 1000).toFixed(1);

  console.log(
    `[hotlens archive] ${date} → ${path} (${outcome.items.length} items in ${secs}s) ${counts}` +
      (outcome.failed.length ? ` failed=${outcome.failed.join(",")}` : ""),
  );

  if (outcome.items.length === 0) {
    console.error("[hotlens archive] captured nothing — every source failed. Not a success.");
    process.exitCode = 1;
  }

  const stats = archiveStats();
  console.log(`[hotlens archive] archive now holds ${stats.days} day(s), ${stats.oldest} → ${stats.newest}`);
}

main().catch((err) => {
  console.error("[hotlens archive] failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
