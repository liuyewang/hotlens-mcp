#!/usr/bin/env node
/**
 * CLI: build a snapshot of the promised boards and push it to KV.
 *
 * Runs on the machine that owns the aggregator key, twice a day, from launchd.
 * It is the only process in the system that talks to the upstream API -- the
 * Worker only reads what this writes. See src/snapshot/build.ts for why.
 *
 *   hotlens-snapshot                      full run, upload
 *   hotlens-snapshot --only=news          one vertical
 *   hotlens-snapshot --only=news --limit=20   smoke test
 *   hotlens-snapshot --no-upload          build only, keep local copies
 */
import { loadDotEnv } from "../env.js";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { loadConfig } from "../config.js";
import { buildSnapshots, SNAPSHOT_CATEGORIES, type SnapshotCategory } from "./build.js";
import { uploadSnapshots, uploadConfigFromEnv } from "./upload.js";

// Must run before loadConfig(): config reads process.env, and the .env loader
// only fills variables that are not already set. Importing the module is not
// enough -- it exports a function and does nothing on its own.
loadDotEnv();

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

async function main(): Promise<void> {
  const config = loadConfig();
  if (!config.tophubKey) {
    throw new Error("No aggregator key. Set HOTLENS_TOPHUB_KEY or tophub_data_key in .env");
  }

  /**
   * A full sweep is now a diagnostic, not routine.
   *
   * The service covers 34 boards; scraping all nine verticals costs about ¥17.2
   * a run and takes 21 minutes, and nothing scheduled does it any more — the
   * cron jobs read the watchlist instead. Requiring an explicit flag means a
   * stray `node dist/snapshot/cli.js` in a shell cannot quietly spend that.
   */
  const only = arg("only") as SnapshotCategory | undefined;
  if (!only && !process.argv.includes("--i-know-this-costs-money")) {
    throw new Error(
      "A full sweep fetches every board in nine verticals (~¥17.2, ~21 min). " +
        "Routine refresh is ~/.hotlens/snapshot-watchlist.mjs instead. " +
        "Add --i-know-this-costs-money to run it anyway, or --only=<vertical> for one.",
    );
  }
  if (only && !SNAPSHOT_CATEGORIES.includes(only)) {
    throw new Error(`--only must be one of: ${SNAPSHOT_CATEGORIES.join(", ")}`);
  }
  const limitPerCategory = arg("limit") ? Number(arg("limit")) : undefined;
  const noUpload = process.argv.includes("--no-upload");

  const t0 = Date.now();
  const snapshots = await buildSnapshots({
    key: config.tophubKey,
    only,
    limitPerCategory,
    log: (line) => console.log(line),
  });

  // Always keep a local copy. When an upload fails halfway, the run is still
  // replayable without spending the key again.
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = join(homedir(), ".hotlens", "snapshots");
  await mkdir(dir, { recursive: true });
  for (const snap of snapshots) {
    const file = join(dir, `${stamp}-${snap.category}.json`);
    await writeFile(file, JSON.stringify(snap), "utf8");
    console.log(`  saved ${file}`);
  }

  if (!noUpload) {
    const cfg = uploadConfigFromEnv();
    await uploadSnapshots(cfg, snapshots, (line) => console.log(line));
  }

  const total = snapshots.reduce((n, s) => n + s.attempted, 0);
  const ok = snapshots.reduce((n, s) => n + s.ok, 0);
  const minutes = ((Date.now() - t0) / 60_000).toFixed(1);
  console.log(`\n${ok}/${total} boards in ${minutes} min`);

  // Exit non-zero when a meaningful share failed, so launchd surfaces it
  // instead of silently serving a snapshot that is mostly holes.
  if (total > 0 && ok / total < 0.7) {
    console.error(`only ${((ok / total) * 100).toFixed(0)}% succeeded; treating as a failed run`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
