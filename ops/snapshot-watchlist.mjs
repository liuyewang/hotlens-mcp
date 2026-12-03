// 抓取 watchlist.json 里的 31 个 tophub 榜，通过认证 Worker 写入 R2。
// 旧 KV 仅在没有配置 R2 ingest 时作为显式回退；registry/Worker 不再依赖
// snapshot:index。单榜失败保留 last-good，整片成功率低于七成则拒绝发布。
//
// 用法：
//   HOTLENS_INGEST_URL=... HOTLENS_INGEST_SECRET=... TOPHUB_KEY=... \
//     node ~/.hotlens/snapshot-watchlist.mjs
//   ... --dry   只抓取并打印结果，不写 R2/KV（验证上游是否正常时用它）

import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { buildSourceShard, canPublishShard } from "./lib/snapshot-contract.mjs";
import { publishSnapshot, readPreviousSnapshot, usingR2 } from "./lib/publish-snapshot.mjs";

const NS = "21ecc4bba8ce4154af601fa04a694239";
const ACCT = "a334f876508f607b0fd8e3c5ae66d5ac";
const TOKEN = process.env.CF_TOKEN;
const TOPHUB = process.env.TOPHUB_KEY;
const BASE = "https://api.tophubdata.com";
const TIMEOUT_MS = 45_000;
const CONCURRENCY = 4;

// 未知参数必须报错。曾经这个脚本不解析参数，`--dry` 被静默忽略，
// 一次「试运行」照样写进 KV——以为在演练，其实已经改线上。
const KNOWN = new Set(["--dry"]);
const unknownArgs = process.argv.slice(2).filter((a) => !KNOWN.has(a));
if (unknownArgs.length) {
  console.error(`未知参数：${unknownArgs.join(" ")}\n支持：--dry（只抓取，不写 KV）`);
  process.exit(2);
}
const DRY = process.argv.includes("--dry");

if (!TOPHUB || (!usingR2() && !TOKEN)) {
  console.error("缺少 TOPHUB_KEY，或旧 KV 模式所需的 CF_TOKEN；R2 模式请配置 HOTLENS_INGEST_URL/HOTLENS_INGEST_SECRET");
  process.exit(2);
}

const HOME = process.env.HOTLENS_HOME ?? `${homedir()}/.hotlens`;
const watchlist = JSON.parse(readFileSync(`${HOME}/watchlist.json`, "utf8"));
const boards = (watchlist.boards ?? []).filter((b) => b.hashid);
if (!boards.length) {
  console.error("watchlist 为空");
  process.exit(2);
}

async function fetchBoard({ hashid }) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(`${BASE}/nodes/${hashid}`, {
      headers: { Authorization: TOPHUB },
      signal: ctl.signal,
    });
    const j = await r.json();
    if (j.error) return { hashid, name: hashid, display: "", domain: "", items: [], error: `${j.status} ${j.msg ?? ""}`.trim() };
    const d = j.data ?? {};
    return {
      hashid,
      name: d.name ?? hashid,
      display: d.display ?? "",
      domain: d.domain ?? "",
      source_fetched_at: new Date().toISOString(),
      items: (d.items ?? []).map((x, i) => ({
        rank: i + 1,
        title: x.title ?? "",
        url: x.url ?? "",
        extra: x.extra ?? "",
        description: x.description ?? "",
      })),
    };
  } catch (e) {
    return { hashid, name: hashid, display: "", domain: "", items: [], error: String(e?.message ?? e) };
  } finally {
    clearTimeout(timer);
  }
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]);
      }
    }),
  );
  return out;
}

async function kvPut(k, v) {
  const r = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${ACCT}/storage/kv/namespaces/${NS}/values/${encodeURIComponent(k)}`,
    { method: "PUT", headers: { Authorization: `Bearer ${TOKEN}` }, body: v },
  );
  if (!r.ok) throw new Error(`KV put ${k} → ${r.status} ${await r.text()}`);
}

async function kvGet(k) {
  const r = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${ACCT}/storage/kv/namespaces/${NS}/values/${encodeURIComponent(k)}`,
    { headers: { Authorization: `Bearer ${TOKEN}` } },
  );
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`KV get ${k} → ${r.status}`);
  return await r.text();
}

const runId = `watch-${randomUUID()}`;
const runDir = process.env.HOTLENS_RUN_DIR ?? `${HOME}/runs`;
const previous = DRY ? null : await readPreviousSnapshot({ source: "watch", legacyGet: kvGet }).catch((error) => {
  console.log(`[watch] 警告：last-good 读取失败，本轮失败榜将不会伪造旧数据：${error.message}`);
  return null;
});

const started = Date.now();
const attemptedAt = new Date(started).toISOString();
console.log(`[watch] 抓取 ${boards.length} 个榜 · run=${runId}`);
// group 写在 watchlist.json 里，tophub 的响应里没有。丢了它，worker 的
// boardGroups() 只能兜底成 news，所有榜会挤进同一个垂类——静默、致命。
// groups 是可选的多标签，没配就退化成单标签。
const results = await pool(boards, CONCURRENCY, async (entry) => {
  const r = await fetchBoard(entry);
  const g = entry.group ?? "news";
  return { ...r, group: g, groups: entry.groups ?? [g] };
});
const ok = results.filter((b) => !b.error && b.items.length > 0);
const bad = results.filter((b) => b.error || b.items.length === 0);
console.log(`[watch] ${ok.length}/${results.length} 成功，${((Date.now() - started) / 1000).toFixed(0)}s`);
for (const b of bad) console.log(`  失败 ${b.hashid} ${b.name} :: ${b.error}`);

const publishedAt = new Date().toISOString();
const payload = buildSourceShard({
  category: "watch",
  shard: 0,
  runId,
  attemptedAt,
  publishedAt,
  candidates: results,
  previous,
});
const publishable = canPublishShard(payload, 0.7);
mkdirSync(runDir, { recursive: true });
writeFileSync(`${runDir}/${runId}.json`, JSON.stringify({ ...payload, publishable, dry: DRY }, null, 2));

if (DRY) {
  console.log(`[watch] --dry：不写 KV。分片将是 ${JSON.stringify(payload).length} 字节，${results.length} 个榜`);
  console.log(`[watch] 示例：${results[0]?.name ?? "?"} / ${results[0]?.display ?? ""} / ${results[0]?.items?.length ?? 0} 条`);
  console.log(`[watch] 本轮成功 ${payload.counts.succeeded}/${payload.counts.attempted}，可服务 ${payload.counts.served}，降级 ${payload.counts.degraded}`);
  if (!publishable) process.exitCode = 1;
} else if (!publishable) {
  console.error(`[watch] 本轮成功率低于七成，不覆盖线上 last-good；运行报告：${runDir}/${runId}.json`);
  process.exitCode = 1;
} else {
  const published = await publishSnapshot({ source: "watch", payload, legacyPut: kvPut });
  console.log(`[watch] 分片已持久化（${published.mode}）`);
}

if (!DRY && publishable && !usingR2()) {
const rawIndex = await kvGet("snapshot:index");
const index = rawIndex ? JSON.parse(rawIndex) : { generated_at: new Date().toISOString(), boards: {} };

/**
 * The watchlist IS the service now.
 *
 * 2026-12-03: the catalogue was cut to the boards the user actually subscribes
 * to. Scraping 1,758 boards twice a day cost about ¥1,055/month for data nobody
 * asked for, so the index is rebuilt from this list instead of being merged
 * into the full one. Every board here points at watch:0 — no more splitting
 * across category shards, because there are no category shards left to split
 * into.
 *
 * Anything outside this list returns 404 from the API, which is honest: we do
 * not have fresh data for it, and a stale answer would be worse than none.
 */
const mapping = {};
let added = 0;
for (const b of results) {
  if (index.boards?.[b.hashid] !== "watch:0") added += 1;
  mapping[b.hashid] = "watch:0";
}
// 别把 rebang 那几条抹掉：小红书/拼多多/公众号是另一个脚本抓的，
// 它们的映射不在 watchlist 里。曾经这里直接 `index.boards = mapping`，
// 结果每次重建都让这三个榜从目录里消失，worker 的 spliceBoardMeta 就取不到。
const rebangBoards = Object.fromEntries(
  Object.entries(index.boards ?? {}).filter(([, where]) => String(where).startsWith("rebang:")),
);
index.boards = { ...rebangBoards, ...mapping };
index.generated_at = index.generated_at ?? new Date().toISOString();
index.rebuilt_at = new Date().toISOString();
index.scope = "watchlist";
await kvPut("snapshot:index", JSON.stringify(index));
console.log(`[watch] index 已重建：${Object.keys(mapping).length} 个榜，全部指向 watch:0（变更 ${added}）`);
}
