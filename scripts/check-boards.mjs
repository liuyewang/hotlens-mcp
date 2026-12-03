#!/usr/bin/env node
/**
 * 对外文案对账：把 README / 官网 / package.json / server.json / MCP 工具描述
 * 里写的榜数与平台名，跟 api.hotlens.ai 的真实结构比一遍。
 *
 * 为什么要这个脚本：加一个榜要改五六个文件的七八处，功能层改完了对外文案
 * 忘了改，外面看到的就是错的数字。人来记不住，靠脚本。
 *
 * 用法：
 *   npm run check:boards          只报告，不动文件
 *   npm run check:boards -- --fix 数字不对时自动改（平台名不自动改，那需要人判断）
 *   npm run check:boards -- --from-file <path>  离线，用保存过的 categories JSON 当基准
 *
 * 退出码 1 表示存在不一致，可直接用于 CI。
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://api.hotlens.ai/v1/categories";
const ALIASES = JSON.parse(readFileSync(join(ROOT, "scripts/board-aliases.json"), "utf8"));

const args = process.argv.slice(2);
const FIX = args.includes("--fix");
const fromFileIdx = args.indexOf("--from-file");
const FROM_FILE = fromFileIdx >= 0 ? args[fromFileIdx + 1] : null;

/** 需要检查的文件，以及它们是"英文文案"还是"中文文案"。 */
const TARGETS = [
  "README.md",
  "site/index.html",
  "package.json",
  "server.json",
  "src/tools/listHotTopics.ts",
  "src/tools/listBoards.ts",
];

/** 自建榜必须在这些文件里被提到，否则等于新榜上线了但外面看不见。 */
const SELF_SCRAPED_FILES = ["README.md", "site/index.html"];

async function loadFacts() {
  let payload;
  if (FROM_FILE) {
    payload = JSON.parse(readFileSync(FROM_FILE, "utf8"));
  } else {
    const res = await fetch(`${API}?t=${Date.now()}`, {
      headers: { "User-Agent": "hotlens-check-boards/1.0" },
    });
    if (!res.ok) throw new Error(`拉 ${API} 失败：HTTP ${res.status}`);
    payload = await res.json();
  }
  const data = payload.data ?? payload;

  const live = new Set();
  const perCategory = {};
  for (const [cat, bucket] of Object.entries(data.categories)) {
    perCategory[cat] = bucket.boards.length;
    for (const b of bucket.boards) live.add(b.hashid);
  }
  return {
    total: data.total,
    distinct: live.size,
    categories: perCategory,
    verticals: Object.keys(perCategory).length,
    live,
  };
}

const problems = [];
const fixes = [];

function check(file, facts) {
  const path = join(ROOT, file);
  if (!existsSync(path)) {
    problems.push({ file, line: 0, msg: "文件不存在" });
    return;
  }
  let text = readFileSync(path, "utf8");
  const lines = text.split("\n");

  // --- 1. 榜总数：形如 "36 boards" / "36 sources" / "36 榜" ---
  // 数字和单位之间可能夹着几个形容词（"29 Chinese trending boards"），
  // 不允许夹词就会漏改，等于给人一个虚假的"全部一致"。
  // (?<!rank ) 挡掉 "rank 1 board" —— 那是取第几条，不是总数。
  // 含 "more" 的串（"32 more boards"）也不是总数，在回调里跳过。
  const boardRe = /(?<!rank )\b(\d{1,4})\s*(?:[A-Za-z][A-Za-z'-]*\s+){0,3}(boards?|sources?|榜)\b/g;
  for (let i = 0; i < lines.length; i++) {
    if (FIX) {
      // 修复模式：直接改写，改掉的不算问题。用 replace 回调保证同一行多处
      // 都能改，且不会因为长度变化打乱后续匹配位置。
      lines[i] = lines[i].replace(boardRe, (full, num, unit) => {
        const got = Number(num);
        // "32 more boards" 说的是还剩多少，不是总数，改它就错了
        if (/\bmore\b/i.test(full)) return full;
        if (got === 0 || got > 200 || got === facts.total) return full;
        fixes.push(`${file}:${i + 1} 榜数 ${got} → ${facts.total}`);
        return `${facts.total} ${unit}`;
      });
    } else {
      let m;
      boardRe.lastIndex = 0;
      while ((m = boardRe.exec(lines[i])) !== null) {
        const got = Number(m[1]);
        // 排除 "4,000-board" 这类量级描述和年份
        if (got > 200 || got === 0) continue;
        if (/\bmore\b/i.test(m[0])) continue;
        if (got !== facts.total) {
          problems.push({
            file,
            line: i + 1,
            msg: `榜数写成 ${got}，实际 ${facts.total}`,
            snippet: m[0],
          });
        }
      }
    }
  }
  text = lines.join("\n");

  // --- 2. 垂类数：形如 "7 verticals" / "七个垂类" / "7 个垂类" ---
  const vertRe = /(\d{1,2})\s*(verticals?|categories|个?垂类|大?分类)/g;
  for (let i = 0; i < lines.length; i++) {
    if (FIX) {
      lines[i] = lines[i].replace(vertRe, (full, num, unit) => {
        const got = Number(num);
        if (got > 20 || got === facts.verticals) return full;
        fixes.push(`${file}:${i + 1} 垂类 ${got} → ${facts.verticals}`);
        return `${facts.verticals} ${unit}`;
      });
    } else {
      let m;
      vertRe.lastIndex = 0;
      while ((m = vertRe.exec(lines[i])) !== null) {
        const got = Number(m[1]);
        if (got > 20) continue;
        if (got !== facts.verticals) {
          problems.push({
            file,
            line: i + 1,
            msg: `垂类数写成 ${got}，实际 ${facts.verticals}`,
            snippet: m[0],
          });
        }
      }
    }
  }
  text = lines.join("\n");

  // --- 3. 文案提到的平台，必须在线上存在 ---
  // 按长度降序，保证 "WeChat Official Accounts" 先于 "WeChat" 被吃掉
  const names = Object.keys(ALIASES.aliases).sort((a, b) => b.length - a.length);
  const consumed = [];
  let scan = text;
  for (const name of names) {
    const ids = ALIASES.aliases[name];
    const idx = scan.indexOf(name);
    if (idx === -1) continue;
    // 标记已消费，避免 "Weibo" 又被 "Wei" 之类前缀重复计
    consumed.push(name);
    const alive = ids.filter((h) => facts.live.has(h));
    if (alive.length === 0) {
      const lineNo = text.slice(0, text.indexOf(name)).split("\n").length;
      problems.push({
        file,
        line: lineNo,
        msg: `文案提到「${name}」，但线上没有对应榜单（${ids.join(", ")} 均已下线或被替换）`,
        snippet: name,
      });
    }
  }

  // --- 4. 自建榜必须在门面文件里出现 ---
  if (SELF_SCRAPED_FILES.includes(file)) {
    for (const hashid of ALIASES._selfScraped) {
      const written = Object.entries(ALIASES.aliases).filter(([, ids]) =>
        ids.includes(hashid)
      );
      const hit = written.some(([name]) => text.includes(name));
      if (!hit) {
        const zh = written[0]?.[0] ?? hashid;
        problems.push({
          file,
          line: 0,
          msg: `自建榜「${zh}」(${hashid}) 没有出现在这个文件里，外面看不到它`,
          snippet: "",
        });
      }
    }
  }

  if (FIX) writeFileSync(path, text);
}

const facts = await loadFacts();

console.log("HotLens 对外文案对账");
console.log(
  `基准: ${FROM_FILE ? FROM_FILE : "api.hotlens.ai"}  ${facts.total} 榜 / ${facts.verticals} 垂类（去重 ${facts.distinct}）`
);
console.log(`分布: ${Object.entries(facts.categories).map(([k, v]) => `${k} ${v}`).join(" · ")}`);
console.log("");

for (const file of TARGETS) check(file, facts);

if (fixes.length) {
  console.log(`已自动修正 ${fixes.length} 处数字：`);
  for (const f of fixes) console.log(`  ✔ ${f}`);
  console.log("");
}

if (problems.length === 0) {
  console.log("✅ 全部一致，没有发现漂移。");
  process.exit(0);
}

console.log(`❌ 发现 ${problems.length} 处不一致：\n`);
for (const p of problems) {
  const where = p.line ? `${p.file}:${p.line}` : p.file;
  console.log(`  ${where}`);
  console.log(`    ${p.msg}`);
  if (p.snippet) console.log(`    原文: ${p.snippet}`);
}
console.log("");
console.log("数字类可用 --fix 自动改；平台名和说明性文字需要人判断。");
process.exit(1);
