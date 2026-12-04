#!/usr/bin/env node
/**
 * 让 README 和官网的榜单表从线上数据长出来，人手不再写平台名。
 *
 * 以前加一个榜要改五六处表格，改漏了外面看到的就是错的。现在表格是
 * 标记块之间的产物，跑一下脚本就重新生成，人只维护 scripts/boards-meta.json
 * 里的展示名（hashid → 一行字，一对一，比原来"写法 → hashid"稳）。
 *
 * 用法：
 *   npm run gen:boards              按线上数据重写两张表
 *   npm run gen:boards -- --check   只校对不写，标记块和线上不一致就退出 1
 *   npm run gen:boards -- --from-file /tmp/cat.json   离线
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { buildBoardsManifest } from "./lib/boards-manifest.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://api.hotlens.ai/v1/categories";
const META = JSON.parse(readFileSync(join(ROOT, "scripts/boards-meta.json"), "utf8"));

const args = process.argv.slice(2);
const CHECK = args.includes("--check");
const fromIdx = args.indexOf("--from-file");
const FROM_FILE = fromIdx >= 0 ? args[fromIdx + 1] : null;

/** 垂类在两张表里的排列顺序，以及官网额外需要的参数列。 */
const ORDER = ["news", "tech", "ent", "community", "shopping", "finance", "government", "newspaper", "general"];

const BEGIN = "<!-- AUTO:boards:start -->";
const END = "<!-- AUTO:boards:end -->";

async function load() {
  let payload;
  if (FROM_FILE) {
    payload = JSON.parse(readFileSync(FROM_FILE, "utf8"));
  } else {
    const res = await fetch(`${API}?t=${Date.now()}`, {
      headers: { "User-Agent": "hotlens-gen-boards/1.0" },
    });
    if (!res.ok) throw new Error(`拉 ${API} 失败：HTTP ${res.status}`);
    payload = await res.json();
  }
  const d = payload.data ?? payload;
  if (!d.categories) throw new Error("返回里没有 categories");
  return d;
}

/** 配置里的书写顺序就是展示顺序，免得接口换个返回次序表格就乱。 */
const RANK = new Map(Object.keys(META.boards).map((id, i) => [id, i]));

function ordered(boards) {
  return [...boards].sort((a, b) => (RANK.get(a.hashid) ?? 999) - (RANK.get(b.hashid) ?? 999));
}

/** 同一垂类里，显示名相同的多个榜合并成 ×N；跨垂类的榜加 * 。 */
function labelCounts(boards, mark = (t) => t) {
  const bold = new Set(META._bold ?? []);
  const seen = new Map();
  for (const b of ordered(boards)) {
    const base = META.boards[b.hashid];
    if (!base) continue;
    // 星号表示"这个榜同时属于别的垂类"，否则同一行里重复出现会被当成两个榜
    const label = (b.groups?.length ?? 0) > 1 ? `${base}*` : base;
    seen.set(label, { n: (seen.get(label)?.n ?? 0) + 1, bold: bold.has(b.hashid) });
  }
  const out = [];
  for (const [label, { n, bold: isBold }] of seen) {
    const text = n > 1 ? `${label} ×${n}` : label;
    out.push(isBold ? mark(text) : text);
  }
  return out;
}

function renderMarkdown(d) {
  const rows = [`| Vertical | Boards |`, `|---|---|`];
  for (const key of ORDER) {
    const cat = d.categories[key];
    if (!cat) continue;
    const labels = labelCounts(cat.boards, (t) => `**${t}**`);
    rows.push(`| ${META.verticals[key] ?? cat.en} ${cat.zh} | ${labels.join(" · ")} |`);
  }
  return rows.join("\n");
}

function renderHtml(d) {
  const rows = [];
  for (const key of ORDER) {
    const cat = d.categories[key];
    if (!cat) continue;
    const labels = labelCounts(cat.boards, (t) => `<b>${t}</b>`).join(" · ");
    // 官网表格多两列：是否需要 key、用什么参数问。这两列是产品事实，
    // 不是数据，所以写死在生成器里。
    rows.push(
      `        <tr><td>${META.verticals[key] ?? cat.en}</td><td>${labels}</td><td>no</td><td><code>category: "${key}"</code></td></tr>`
    );
  }
  return rows.join("\n");
}

function splice(text, block, file) {
  const start = text.indexOf(BEGIN);
  const end = text.indexOf(END);
  if (start === -1 || end === -1) {
    throw new Error(`${file} 里找不到 ${BEGIN} / ${END} 标记`);
  }
  return text.slice(0, start + BEGIN.length) + "\n" + block + "\n" + text.slice(end);
}

const d = await load();

// 对账配置本身：线上有的榜必须配名字，配了名字的也必须是线上真有的榜。
const liveIds = new Set();
for (const cat of Object.values(d.categories)) for (const b of cat.boards) liveIds.add(b.hashid);

const missingLabel = [...liveIds].filter((id) => !META.boards[id]);
const staleLabel = Object.keys(META.boards).filter((id) => !liveIds.has(id));

if (missingLabel.length) {
  console.error(`❌ ${missingLabel.length} 个榜没有配展示名（去 scripts/boards-meta.json 的 boards 里补一行）：`);
  for (const id of missingLabel) {
    const found = Object.values(d.categories).flatMap((c) => c.boards).find((b) => b.hashid === id);
    console.error(`   ${id}  ${found?.name ?? "?"} / ${found?.display ?? ""}`);
  }
}
if (staleLabel.length) {
  console.error(`❌ ${staleLabel.length} 条展示名指向已不存在的榜（该删）：`);
  for (const id of staleLabel) console.error(`   ${id}  ${META.boards[id]}`);
}
if (missingLabel.length || staleLabel.length) process.exit(1);

const targets = [
  { file: "README.md", block: renderMarkdown(d) },
  { file: "site/index.html", block: renderHtml(d) },
];

let drift = 0;
for (const { file, block } of targets) {
  const path = join(ROOT, file);
  if (!existsSync(path)) {
    console.error(`❌ ${file} 不存在`);
    process.exit(1);
  }
  const before = readFileSync(path, "utf8");
  const after = splice(before, block, file);
  if (before === after) {
    console.log(`  ✔ ${file} 已是最新`);
    continue;
  }
  drift++;
  if (CHECK) {
    console.log(`  ❌ ${file} 的表格与线上不一致，需要 npm run gen:boards`);
  } else {
    writeFileSync(path, after);
    console.log(`  ✎ ${file} 已重新生成`);
  }
}

// 对外公开 manifest：只汇总注册表 + 展示元数据的公开字段，内部采集配置不进产物。
const REGISTRY = JSON.parse(readFileSync(join(ROOT, "registry/boards.json"), "utf8"));
const manifest = buildBoardsManifest(REGISTRY, META);
const manifestText = JSON.stringify(manifest, null, 2) + "\n";
const manifestPath = join(ROOT, "site/boards-manifest.json");

if (!existsSync(manifestPath) || readFileSync(manifestPath, "utf8") !== manifestText) {
  drift++;
  if (CHECK) {
    console.log(`  ❌ site/boards-manifest.json 与注册表不一致，需要 npm run gen:boards`);
  } else {
    writeFileSync(manifestPath, manifestText);
    console.log(`  ✎ site/boards-manifest.json 已重新生成`);
  }
} else {
  console.log(`  ✔ site/boards-manifest.json 已是最新`);
}

const totals = ORDER.filter((k) => d.categories[k])
  .map((k) => `${k} ${d.categories[k].boards.length}`)
  .join(" · ");
console.log(`\n基准: ${FROM_FILE ?? "api.hotlens.ai"}  ${d.total} 榜（去重）`);
console.log(`按垂类: ${totals}`);

if (CHECK && drift) process.exit(1);
