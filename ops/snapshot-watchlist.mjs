// 抓取 watchlist.json 里的榜，写到 KV 的 snapshot:watch:0 分片，并把映射合并进
// snapshot:index。
//
// 为什么单独一个脚本而不复用 src/snapshot：那条链是按 catalogue 的 cid 分类
// 走的，而小红书/拼多多这类补充榜要么不在我们要的六分类里，要么在 webhook
// 订阅之外。硬塞进分类会污染 index 的语义，单独一个 watch 分片更干净，Worker
// 侧也不用改——它本来就是「查 index 拿分片号」。
//
// 用法：
//   CF_TOKEN=... TOPHUB_KEY=... node ~/.hotlens/snapshot-watchlist.mjs
//   ... --dry   只抓取并打印结果，不写 KV（验证上游是否正常时用它）

import { readFileSync } from "node:fs";
import { homedir } from "node:os";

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

if (!TOKEN || !TOPHUB) {
  console.error("缺少 CF_TOKEN 或 TOPHUB_KEY");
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

const started = Date.now();
console.log(`[watch] 抓取 ${boards.length} 个榜`);
// group 写在 watchlist.json 里，tophub 的响应里没有。丢了它，worker 的
// boardGroups() 只能兜底成 news，所有榜会挤进同一个垂类——静默、致命。
// groups 是可选的多标签，没配就退化成单标签。
const results = await pool(boards, CONCURRENCY, async (entry) => {
  const r = await fetchBoard(entry);
  const g = entry.group ?? "news";
  return { ...r, group: g, groups: entry.groups ?? [g] };
});
const ok = results.filter((b) => !b.error);
const bad = results.filter((b) => b.error);
console.log(`[watch] ${ok.length}/${results.length} 成功，${((Date.now() - started) / 1000).toFixed(0)}s`);
for (const b of bad) console.log(`  失败 ${b.hashid} ${b.name} :: ${b.error}`);

const payload = {
  category: "watch",
  shard: 0,
  generated_at: new Date().toISOString(),
  boards: results,
};
if (DRY) {
  console.log(`[watch] --dry：不写 KV。分片将是 ${JSON.stringify(payload).length} 字节，${results.length} 个榜`);
  console.log(`[watch] 示例：${results[0]?.name ?? "?"} / ${results[0]?.display ?? ""} / ${results[0]?.items?.length ?? 0} 条`);
  const good = ok.length;
  console.log(`[watch] 成功率 ${good}/${results.length}${good / results.length < 0.7 ? "（低于七成，正式跑会退出码 1）" : ""}`);
  process.exit(0);
}
await kvPut("snapshot:watch:0", JSON.stringify(payload));
console.log("[watch] 分片已写入 snapshot:watch:0");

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

// 成功率低于七成视为异常，让 launchd 日志和退出码能看出来
if (ok.length / results.length < 0.7) process.exitCode = 1;
