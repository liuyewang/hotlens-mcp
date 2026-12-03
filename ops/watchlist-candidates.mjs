#!/usr/bin/env node
/**
 * 记下"webhook 推来了、但我们还没收录"的榜。
 *
 * 为什么单独记一份而不是直接改 watchlist：用户订阅了 40 多个榜，但上游是按变化
 * 推送的，一个榜可能几天才推一次。今天只见到 39 个就说明还没推完，此时改
 * watchlist 等于把"暂时没动静"误判成"已经不存在"。
 *
 * 所以这里只累积、不动作：每次运行合并当天的推送账，记下每个未收录榜的首次/末次
 * 出现时间和累计次数。攒够、或者观察够久，再由人决定收不收。
 *
 * 用法：node watchlist-candidates.mjs [--date YYYY-MM-DD] [--json]
 */

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const HOME = homedir();
const DIR = join(HOME, ".hotlens");
const WATCHLIST = join(DIR, "watchlist.json");
const OUT = join(DIR, "watchlist-candidates.json");

/** 测试榜不进候选，否则每次都要人眼过滤一遍。 */
const IGNORE = new Set(["TESTSMOKE01"]);

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

/**
 * curl 而不是 fetch：api.hotlens.ai 前面的 Cloudflare 会拦掉看起来像脚本的
 * User-Agent，node 的默认 UA 正好命中。curl 的 UA 能过。
 */
function fetchStats(date) {
  const url = `https://api.hotlens.ai/wh/stats${date ? `?date=${date}` : ""}`;
  const raw = execFileSync("curl", ["-s", "-m", "25", url], { encoding: "utf8" });
  return JSON.parse(raw);
}

function loadJson(path, fallback) {
  if (!existsSync(path)) return fallback;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
}

const date = arg("date", null);
const asJson = process.argv.includes("--json");

const stats = fetchStats(date);
const today = stats.date;

const w = loadJson(WATCHLIST, []);
const boards = Array.isArray(w) ? w : w.boards ?? [];
const watched = new Set(boards.map((b) => b.hashid));

const store = loadJson(OUT, { updated_at: null, candidates: {} });
store.candidates ??= {};

let added = 0;
for (const b of stats.boards ?? []) {
  if (IGNORE.has(b.hashid) || watched.has(b.hashid)) continue;
  const existing = store.candidates[b.hashid];
  if (!existing) added++;

  const c = (store.candidates[b.hashid] ??= {
    name: b.name,
    first_seen: today,
    hits_by_day: {},
    days: [],
  });
  c.name = b.name || c.name;
  c.last_seen = today;
  // 按天覆盖而不是累加：同一天重跑两次不应该把推送次数算成两倍。
  c.hits_by_day ??= {};
  c.hits_by_day[today] = b.hits;
  c.hits_total = Object.values(c.hits_by_day).reduce((sum, n) => sum + n, 0);
  // days 是唯一真相：days_seen 由它算出来，不单独累加，否则重跑会翻倍。
  if (!c.days.includes(today)) c.days.push(today);
  c.days_seen = c.days.length;
}

store.updated_at = new Date().toISOString();
writeFileSync(OUT, JSON.stringify(store, null, 2) + "\n");

const list = Object.entries(store.candidates).sort(
  (a, b) => b[1].days_seen - a[1].days_seen || b[1].hits_total - a[1].hits_total,
);

if (asJson) {
  console.log(JSON.stringify({ date: today, pushed: stats.distinct_boards, watched: boards.length, candidates: list.map(([hashid, v]) => ({ hashid, ...v })) }, null, 2));
} else {
  console.log(`[${today}] 推送 ${stats.distinct_boards} 个 / 已收录 ${boards.length} 个 / 候选 ${list.length} 个（本次新增 ${added}）`);
  for (const [hashid, v] of list) {
    console.log(`  ${hashid}  ${v.name}  出现 ${v.days_seen} 天 / 累计 ${v.hits_total} 次  首次 ${v.first_seen}`);
  }
}
