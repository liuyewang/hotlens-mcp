#!/usr/bin/env node
import { loadDotEnv } from "../env.js";
import { availablePlatforms, fetchFromPlatforms } from "../sources/registry.js";
import { makeItem } from "../sources/types.js";
import { archiveStats, saveDay, todayLocal } from "./store.js";
import { BRIEF_PLATFORMS, briefBoard } from "../brief/enrich.js";
import { loadBriefs, saveBriefs } from "../brief/store.js";
import { loadConfig } from "../config.js";
import type { HotItem } from "../types.js";

/**
 * Capture one snapshot of every enabled platform and write it to the archive.
 *
 * Intended to run from cron once a day. It writes exactly one file per day, so
 * running it twice simply overwrites today's snapshot with a fresher one.
 */
/**
 * Board ids used by the English brief, and where they live in the service.
 *
 * Baidu is absent from the account's watchlist, so it is dropped rather than
 * fetched on the side: the brief reads four boards instead of five, which
 * changes nothing a reader would notice.
 */
const SERVICE_BOARDS: Record<string, string> = {
  weibo: "KqndgxeLl9",
  douyin: "DpQvNABoNE",
  zhihu: "mproPpoq6O",
  bilibili: "74KvxwokxM",
};

/** Read boards from the service. No credits: the Worker only touches KV. */
async function fetchFromService(limit: number): Promise<{ items: HotItem[]; failed: string[] }> {
  const items: HotItem[] = [];
  const failed: string[] = [];
  const base = (process.env.HOTLENS_FREE_BASE || "https://api.hotlens.ai").replace(/\/+$/, "");

  for (const [id, hashid] of Object.entries(SERVICE_BOARDS)) {
    try {
      const res = await fetch(`${base}/v1/boards/${hashid}?limit=${limit}`, {
        signal: AbortSignal.timeout(20_000),
      });
      const payload = (await res.json()) as {
        error?: boolean;
        data?: { items?: Array<Record<string, unknown>> };
        msg?: string;
      };
      const raw = payload.data?.items;
      if (payload.error || !raw?.length) {
        failed.push(id);
        console.error(`[hotlens archive] ${id}: ${payload.msg ?? "no items"}`);
        continue;
      }
      for (const it of raw) {
        items.push(
          makeItem(
            id,
            Number(it.rank) || items.length + 1,
            String(it.title ?? ""),
            String(it.url ?? ""),
            typeof it.extra === "string" ? it.extra : undefined,
            typeof it.description === "string" ? it.description : undefined,
            typeof it.thumbnail === "string" ? it.thumbnail : undefined,
          ),
        );
      }
      console.log(`[hotlens archive] ${id}: ${raw.length} items from the service`);
    } catch (err) {
      failed.push(id);
      console.error(`[hotlens archive] ${id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { items, failed };
}

async function main(): Promise<void> {
  // A cron job's working directory is not necessarily the project, so the .env
  // next to the installed package is what gets read.
  loadDotEnv();

  /**
   * Two ways in.
   *
   * `--from-api` reads api.hotlens.ai, which serves the watchlist shard out of
   * KV: no upstream call, no credits. That is now the default path for cron,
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

  // The English brief is a derived reading of the snapshot above, written to
  // its own directory so the raw record stays untouched and re-generatable.
  const config = loadConfig();
  const skipBrief = process.argv.includes("--no-brief");
  if (skipBrief) {
    console.log("[hotlens brief] skipped (--no-brief)");
  } else if (!config.llm.apiKey) {
    console.log("[hotlens brief] skipped: HOTLENS_LLM_API_KEY is not set");
  } else {
    const boards = [];
    const briefStart = Date.now();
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
        const brief = await briefBoard(spec.id, spec.label, items.slice(0, 20), date, config.llm);
        boards.push(brief);
        const wall = ((Date.now() - t0) / 1000).toFixed(1);
        console.log(
          `[hotlens brief] ${spec.id}: ${brief.items.length}/${items.slice(0, 20).length} translated in ${wall}s` +
            (brief.missing ? ` (${brief.missing} skipped by the model)` : ""),
        );
      } catch (err) {
        // One board failing must not lose the four that worked.
        console.error(
          `[hotlens brief] ${spec.id}: failed — ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (boards.length > 0) {
      const day = {
        date,
        generated_at: new Date().toISOString(),
        model: config.llm.model,
        boards,
      };
      const briefPath = saveBriefs(day);
      const total = boards.reduce((sum, b) => sum + b.items.length, 0);
      const wall = ((Date.now() - briefStart) / 1000).toFixed(1);
      console.log(
        `[hotlens brief] ${total} headlines in ${wall}s → ${briefPath} (${boards.length} boards)`,
      );
      await publishBrief(day);
    } else {
      console.error("[hotlens brief] nothing translated; no brief written for this date.");
    }
  }

  const stats = archiveStats();
  console.log(`[hotlens archive] archive now holds ${stats.days} day(s), ${stats.oldest} → ${stats.newest}`);
}

/**
 * Push the brief to the Worker's KV so api.hotlens.ai/brief can serve it.
 *
 * Optional on purpose: the archive is useful without it, and a machine that
 * has no Cloudflare token should still produce a brief rather than fail.
 */
async function publishBrief(day: { date: string; generated_at: string; model: string; boards: unknown[] }): Promise<void> {
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const account = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const namespace = process.env.HOTLENS_BRIEF_KV_ID?.trim() || "21ecc4bba8ce4154af601fa04a694239";

  if (!token || !account) {
    console.log("[hotlens brief] not published: CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID not set");
    return;
  }

  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces/${namespace}/values/${encodeURIComponent(`brief:${day.date}`)}`,
    {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "text/plain" },
      body: JSON.stringify(day),
    },
  );

  if (!res.ok) {
    console.error(`[hotlens brief] publish failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
    return;
  }
  console.log(`[hotlens brief] published brief:${day.date} to KV`);
}

main().catch((err) => {
  console.error("[hotlens archive] failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
