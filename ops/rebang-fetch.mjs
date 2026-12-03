// rebang.today 抓取器 —— 补 tophub 已经死掉的榜，以及它从来没有的榜。
//
// 覆盖三个：小红书、拼多多（tophub 停更）、微信公众号（tophub 从未收录）。
// 抓取全部交给 ego-browser 里的真实 Chromium，见 `ego/fetch-rebang.js`。
//
// 2026-12-03 之前这三个走两条路：小红书/拼多多 curl + HTML 正则，
// 公众号单独开浏览器。合并的理由不是「统一好看」，是公众号本来就是客户端
// 渲染的，浏览器这条路早晚都得有；既然有了，SSR 那两个也并进来，
// 改版时只需维护一套选择器，不用同时怀疑「是页面变了还是解析器坏了」。
//
// 用法：
//   HOTLENS_INGEST_URL=... HOTLENS_INGEST_SECRET=... \
//     node ~/.hotlens/rebang-fetch.mjs [--dry]
// 旧 KV 仅在没有配置 R2 ingest 时作为显式回退。

import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { buildSourceShard, canPublishShard } from "./lib/snapshot-contract.mjs";
import { publishSnapshot, readPreviousSnapshot, usingR2 } from "./lib/publish-snapshot.mjs";

const NS = "21ecc4bba8ce4154af601fa04a694239";
const ACCT = "a334f876508f607b0fd8e3c5ae66d5ac";
const CF_TOKEN = process.env.CF_TOKEN;
const DRY = process.argv.includes("--dry");

// ego lite 的 CLI 是软链，不进 PATH，这里写死再留个环境变量口子
const EGO_BIN = process.env.EGO_BIN ?? `${homedir()}/.local/bin/ego-browser`;
const EGO_SCRIPT = `${homedir()}/.hotlens/ego/fetch-rebang.js`;
const EGO_OUT = `${homedir()}/.hotlens/rebang/rebang-latest.json`;
const SHARD_KEY = "snapshot:rebang:0";

async function kvPut(k, v) {
  const r = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${ACCT}/storage/kv/namespaces/${NS}/values/${encodeURIComponent(k)}`,
    { method: "PUT", headers: { Authorization: `Bearer ${CF_TOKEN}` }, body: v },
  );
  if (!r.ok) throw new Error(`KV put ${k} → ${r.status} ${await r.text()}`);
}

async function kvGet(k) {
  const r = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${ACCT}/storage/kv/namespaces/${NS}/values/${encodeURIComponent(k)}`,
    { headers: { Authorization: `Bearer ${CF_TOKEN}` } },
  );
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`KV get ${k} → ${r.status}`);
  return await r.text();
}

/**
 * 跑 ego 脚本拿三个榜。
 *
 * 开跑前先删产物：如果 ego 挂了而我们没删，readFileSync 会读到上一轮的
 * 陈旧数据，当成今天的榜单写上线——这种静默错误比抓取失败危险得多。
 */
function fetchViaEgo() {
  try {
    rmSync(EGO_OUT, { force: true });
  } catch {}
  execFileSync(EGO_BIN, ["nodejs"], {
    input: readFileSync(EGO_SCRIPT),
    timeout: 240_000,
    stdio: ["pipe", "pipe", "inherit"],
  });
  if (!existsSync(EGO_OUT)) throw new Error("ego 没有产出文件");
  return JSON.parse(readFileSync(EGO_OUT, "utf8"));
}

const started = Date.now();
const runId = `rebang-${randomUUID()}`;
const fetched = fetchViaEgo();

const previous = DRY ? null : await readPreviousSnapshot({ source: "rebang", legacyGet: kvGet });
const attemptedAt = fetched.attempted_at ?? new Date(started).toISOString();
const payload = buildSourceShard({
  category: "rebang",
  shard: 0,
  runId,
  attemptedAt,
  publishedAt: new Date().toISOString(),
  candidates: fetched.boards,
  previous,
});
const publishable = canPublishShard(payload, 0.7);
const lives = payload.boards.filter((board) => Array.isArray(board.items) && board.items.length > 0);
for (const board of payload.boards) {
  if (board.degraded) console.log(`[rebang] ${board.name}: 本轮失败，${board.items.length ? `沿用 ${board.items.length} 条 last-good，采集时间仍为 ${board.source_fetched_at}` : "无历史数据可退"}`);
  else console.log(`[rebang] ${board.name}: ${board.items.length} 条 · ${board.source_fetched_at}`);
}

const stamp = runId;
mkdirSync(`${homedir()}/.hotlens/rebang`, { recursive: true });
writeFileSync(`${homedir()}/.hotlens/rebang/${stamp}.json`, JSON.stringify({ ...payload, publishable, dry: DRY }, null, 2));
console.log(`[rebang] 本地运行报告 ${homedir()}/.hotlens/rebang/${stamp}.json`);

if (!publishable) {
  console.error(`[rebang] 本轮成功 ${payload.counts.succeeded}/${payload.counts.attempted}，不覆盖线上 last-good`);
  process.exitCode = 1;
} else if (DRY) {
  console.log(`[rebang] --dry，不上传；本轮成功 ${payload.counts.succeeded}，可服务 ${payload.counts.served}，降级 ${payload.counts.degraded}`);
} else {
  const published = await publishSnapshot({ source: "rebang", payload, legacyPut: kvPut });
  console.log(`[rebang] 分片已持久化（${published.mode}）`);

  if (!usingR2()) {
    const rawIndex = await kvGet("snapshot:index");
    const index = rawIndex ? JSON.parse(rawIndex) : { generated_at: new Date().toISOString(), boards: {} };
    index.boards = index.boards ?? {};
    for (const b of lives) index.boards[b.hashid] = "rebang:0";
    index.rebuilt_at = new Date().toISOString();
    await kvPut("snapshot:index", JSON.stringify(index));
    console.log(`[rebang] index 已映射 ${lives.length} 个榜 → rebang:0`);
  }
  console.log(`[rebang] 发布完成，耗时 ${((Date.now() - started) / 1000).toFixed(1)}s`);
}
