// 从各分片重建 snapshot:index。
//
// 背景：snapshot-watchlist.mjs 的早期版本无条件把 watch 分片里的榜写成
// watch:0，连微博、知乎这些原本属于 news:x 的也一并劫持。这里以分片内容为
// 事实来源重算归属——分片里写着自己属于哪个 category 和 shard，比任何推测
// 都可靠。只在所有分类里都找不到的榜才归到 watch:0。

import { readFileSync } from "node:fs";
import { homedir } from "node:os";

const NS = "21ecc4bba8ce4154af601fa04a694239";
const ACCT = "a334f876508f607b0fd8e3c5ae66d5ac";
if (process.env.HOTLENS_ALLOW_LEGACY_KV !== "1") {
  console.error("rebuild-index 仅用于旧 KV 迁移；正常发布请走 R2 ingest。确认迁移时显式设置 HOTLENS_ALLOW_LEGACY_KV=1。");
  process.exit(2);
}
const TOKEN = process.env.CF_TOKEN;
if (!TOKEN) {
  console.error("缺少 CF_TOKEN");
  process.exit(2);
}

const api = `https://api.cloudflare.com/client/v4/accounts/${ACCT}/storage/kv/namespaces/${NS}`;
const H = { Authorization: `Bearer ${TOKEN}` };

async function list(prefix) {
  const out = [];
  let cursor = "";
  do {
    const u = new URL(`${api}/keys`);
    u.searchParams.set("prefix", prefix);
    u.searchParams.set("limit", "1000");
    if (cursor) u.searchParams.set("cursor", cursor);
    const r = await fetch(u, { headers: H });
    const j = await r.json();
    for (const k of j.result ?? []) out.push(k.name);
    cursor = j.result_info?.cursor ?? "";
  } while (cursor);
  return out;
}

async function get(k) {
  const r = await fetch(`${api}/values/${encodeURIComponent(k)}`, { headers: H });
  return r.ok ? await r.text() : null;
}

async function put(k, v) {
  const r = await fetch(`${api}/values/${encodeURIComponent(k)}`, { method: "PUT", headers: H, body: v });
  if (!r.ok) throw new Error(`PUT ${k} → ${r.status}`);
}

const keys = await list("snapshot:");
const shardKeys = keys.filter((k) => /^snapshot:[a-z]+:\d+$/.test(k)).filter((k) => k !== "snapshot:watch:0");
console.log(`发现 ${shardKeys.length} 个分类分片`);

const map = {};
const seen = {};
for (const k of shardKeys) {
  const raw = await get(k);
  if (!raw) {
    console.log(`  跳过 ${k}（读不到）`);
    continue;
  }
  let p;
  try {
    p = JSON.parse(raw);
  } catch {
    console.log(`  跳过 ${k}（非 JSON）`);
    continue;
  }
  const cat = p.category;
  const shard = p.shard;
  const tag = `${cat}:${shard}`;
  seen[cat] = (seen[cat] ?? 0) + (p.boards ?? []).length;
  for (const b of p.boards ?? []) {
    if (b?.hashid) map[b.hashid] = tag;
  }
}
console.log("各分类收录：", seen);

// watch 分片只补位，不抢占
const wraw = await get("snapshot:watch:0");
let watchOnly = 0;
if (wraw) {
  const w = JSON.parse(wraw);
  for (const b of w.boards ?? []) {
    if (b?.hashid && !map[b.hashid]) {
      map[b.hashid] = "watch:0";
      watchOnly += 1;
    }
  }
  console.log(`watch 分片独有 ${watchOnly} 个榜`);
}

/**
 * The shards we scrape ourselves win outright.
 *
 * tophub still lists 小红书 and 拼多多 under ent/shopping, but those verticals
 * have been dead for weeks — pointing at them serves a stale board and hides
 * the live one. Our own shard is the only place that has real data, so it must
 * override whatever the upstream-derived shards said, not merely fill gaps.
 */
let forced = 0;
for (const k of ["snapshot:rebang:0"]) {
  const raw = await get(k);
  if (!raw) continue;
  let p;
  try {
    p = JSON.parse(raw);
  } catch {
    continue;
  }
  for (const b of p.boards ?? []) {
    if (!b?.hashid) continue;
    if (map[b.hashid] !== "rebang:0") forced += 1;
    map[b.hashid] = "rebang:0";
  }
}
if (forced) console.log(`rebang 分片强制接管 ${forced} 个榜（原属上游分片）`);

const oldRaw = await get("snapshot:index");
const old = oldRaw ? JSON.parse(oldRaw) : {};
const index = {
  generated_at: old.generated_at ?? new Date().toISOString(),
  rebuilt_at: new Date().toISOString(),
  boards: map,
};
await put("snapshot:index", JSON.stringify(index));

const byShard = {};
for (const v of Object.values(map)) byShard[v] = (byShard[v] ?? 0) + 1;
console.log(`index 已重建：${Object.keys(map).length} 个榜，覆盖 ${Object.keys(byShard).length} 个分片`);
for (const h of ["L4MdA5ldxD", "ARe1QZ2e7n", "KqndgxeLl9", "mproPpoq6O"]) {
  console.log(`  ${h} -> ${map[h] ?? "缺失"}`);
}

// 与本地 catalogue 对一下，确认没有凭空多出来的榜
const cat = JSON.parse(readFileSync(`${homedir()}/.hotlens/boards.json`, "utf8"));
const catIds = new Set((cat.boards ?? cat.data ?? []).map((b) => b.hashid));
const unknown = Object.keys(map).filter((h) => !catIds.has(h));
console.log(`不在 catalogue 中的榜：${unknown.length} 个 ${unknown.slice(0, 8).join(" ")}`);
