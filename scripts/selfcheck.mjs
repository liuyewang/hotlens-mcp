#!/usr/bin/env node
/**
 * 项目自检：一次跑完所有"会漂移"的东西。
 *
 * 为什么需要它：这个项目里同一件事有三四个副本——榜数写在 README、官网、
 * package.json、工具描述里；垂类写在 watchlist、worker、文案里；版本写在
 * package.json、server.json、package-lock 里。改一处忘三处是常态，靠人记不住。
 *
 * 每一项只回答一个问题：**现在这一处，和线上事实一致吗？**
 * 不一致就红，并说清改哪个文件。
 *
 * 用法：
 *   npm run selfcheck            全跑，联网
 *   npm run selfcheck -- --offline   跳过需要网络的三项
 *   npm run selfcheck -- --json      机器可读输出（给 CI 或定时任务用）
 *
 * 退出码 1 = 有漂移。可直接串进 CI 或 cron。
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://api.hotlens.ai";
const args = process.argv.slice(2);
const OFFLINE = args.includes("--offline");
const JSON_OUT = args.includes("--json");

const checks = [];
function record(name, status, detail, hint) {
  checks.push({ name, status, detail, hint });
  if (!JSON_OUT) {
    const mark = status === "pass" ? "  ✔" : status === "skip" ? "  ○" : "  ✘";
    console.log(`${mark} ${name}`);
    if (detail) console.log(`      ${detail}`);
    if (status === "fail" && hint) console.log(`      → ${hint}`);
  }
}

function sh(cmd, argv) {
  return execFileSync(cmd, argv, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

async function getJson(path) {
  const res = await fetch(`${API}${path}${path.includes("?") ? "&" : "?"}t=${Date.now()}`, {
    headers: { "User-Agent": "hotlens-selfcheck/1.0" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ── 1. 测试 ────────────────────────────────────────────────────────────────
try {
  const out = sh("npm", ["test"]);
  // Node 22 的 spec reporter 打 "# pass 35"，Node 23 起改成 "ℹ pass 35"。
  // 只认 "#" 会让本地（22）绿、CI（24）红，而且 detail 还写成 "? 过 / ? 失败"，
  // 看上去像测试挂了，实际是一行正则没对上。两种都认。
  const pass = /[#ℹ]\s*pass (\d+)/.exec(out)?.[1];
  const fail = /[#ℹ]\s*fail (\d+)/.exec(out)?.[1];
  if (pass === undefined || fail === undefined) {
    record(
      "单元测试",
      "fail",
      "测试跑完了，但没认出汇总行——Node 的输出格式可能又变了",
      "npm test 看原始输出，或更新这里的正则",
    );
  } else if (fail !== "0") {
    record("单元测试", "fail", `${pass} 过 / ${fail} 失败`, "npm test 看具体断言");
  } else {
    record("单元测试", "pass", `${pass} 个全过`);
  }
} catch (err) {
  record("单元测试", "fail", String(err.stdout ?? err).split("\n").slice(-6).join(" "), "npm test");
}

// ── 2. 类型与构建 ──────────────────────────────────────────────────────────
try {
  sh("npm", ["run", "build"]);
  record("构建", "pass", "tsc 无错误");
} catch (err) {
  record("构建", "fail", String(err.stdout ?? err).split("\n").slice(-4).join(" "), "npm run build");
}

// ── 3. 对外文案对账 ────────────────────────────────────────────────────────
if (OFFLINE) {
  record("文案对账", "skip", "离线模式跳过");
} else {
  try {
    const out = sh("npm", ["run", "check:boards"]);
    record("文案对账", "pass", out.split("\n").filter((l) => l.includes("一致")).slice(-1)[0]?.trim() ?? "一致");
  } catch (err) {
    const text = String(err.stdout ?? err);
    const hits = text.split("\n").filter((l) => l.trim().startsWith("✘")).slice(0, 5);
    record("文案对账", "fail", hits.join(" | ") || "见 npm run check:boards", "npm run check:boards:fix 改数字，平台名要人判断");
  }
}

// ── 4. 榜表生成一致性 ──────────────────────────────────────────────────────
if (OFFLINE) {
  record("榜表一致性", "skip", "离线模式跳过");
} else {
  try {
    sh("npm", ["run", "gen:boards", "--", "--check"]);
    record("榜表一致性", "pass", "README / 官网表格与线上数据一致");
  } catch (err) {
    record("榜表一致性", "fail", String(err.stdout ?? err).split("\n").slice(-3).join(" "), "npm run gen:boards 重新生成");
  }
}

// ── 5. 死代码：src 下有没有没人 import 的模块 ──────────────────────────────
// 按路径解析，不按文件名。曾经用文件名匹配，sources/types.ts 和 types.ts
// 同名互串，一个只在测试里被用到的正常模块被判成死代码——这种误报会让人
// 直接把整个检查关掉，比没有还糟。
{
  const collect = (dir, ext) => {
    const out = [];
    if (!existsSync(dir)) return out;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) out.push(...collect(p, ext));
      else if (ext.test(e.name)) out.push(p);
    }
    return out;
  };

  const srcFiles = collect(join(ROOT, "src"), /\.ts$/);
  const consumers = [...collect(join(ROOT, "test"), /\.(ts|mjs|js)$/), ...collect(join(ROOT, "scripts"), /\.(ts|mjs|js)$/)];

  // bin 入口和手动命令行不是"被 import"才活的
  const entries = new Set(["index.ts", "archive/cli.ts", "snapshot/cli.ts"].map((r) => join(ROOT, "src", r)));

  // 从每个文件里抽出所有 from "..." / import("...") 的说明符，解析成绝对 .ts 路径
  const imported = new Set();
  for (const file of [...srcFiles, ...consumers]) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g)) {
      const resolved = join(dirname(file), m[1]).replace(/\.(js|mjs)$/, ".ts");
      imported.add(resolved);
    }
  }

  // Ambient .d.ts files participate in type checking without a runtime import.
  const runtimeFiles = srcFiles.filter(file => !file.endsWith(".d.ts"));
  const orphans = runtimeFiles
    .filter((f) => !entries.has(f) && !imported.has(f))
    .map((f) => f.slice(join(ROOT, "src").length + 1));

  if (orphans.length) record("死代码", "fail", orphans.join(", "), "确认后删除，或补 import");
  else record("死代码", "pass", `${runtimeFiles.length} 个运行模块均有引用或入口`);
}

// ── 6. 线上结构与文案声称的一致 ────────────────────────────────────────────
if (OFFLINE) {
  record("线上结构", "skip", "离线模式跳过");
} else {
  try {
    const [cats, cat] = await Promise.all([getJson("/v1/categories"), getJson("/v1/catalogue")]);
    const total = cats.total;
    const verticals = Object.keys(cats.categories).length;
    const catalogueCount = cat.data?.length ?? cat.boards?.length ?? 0;
    if (catalogueCount !== total) {
      record("线上结构", "fail", `/v1/categories total=${total} 但 /v1/catalogue=${catalogueCount}`, "注册表目录不一致，检查 registry 生成物和 R2 current");
    } else {
      const sums = Object.values(cats.categories).reduce((n, c) => n + c.boards.length, 0);
      record("线上结构", "pass", `${total} 榜 / ${verticals} 垂类（标签相加 ${sums}）`);
    }
  } catch (err) {
    record("线上结构", "fail", String(err.message), "curl https://api.hotlens.ai/v1/categories");
  }
}

// ── 7. 版本三处一致 + 与 npm 已发布版本对齐 ────────────────────────────────
{
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const server = JSON.parse(readFileSync(join(ROOT, "server.json"), "utf8"));
  const lockVersion = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8")).version;
  const pkgVersions = server.packages?.map((p) => p.version) ?? [];
  const all = [pkg.version, server.version, lockVersion, ...pkgVersions];
  const uniq = [...new Set(all)];
  if (uniq.length !== 1) {
    record("版本一致", "fail", `package.json=${pkg.version} server.json=${server.version} lock=${lockVersion}`, "四处要同时改");
  } else if (OFFLINE) {
    record("版本一致", "pass", `${uniq[0]}（未核对 npm）`);
  } else {
    try {
      const res = await fetch(`https://registry.npmjs.org/hotlens-mcp/latest?t=${Date.now()}`);
      const latest = (await res.json()).version;
      if (latest === pkg.version) record("版本一致", "pass", `${pkg.version}，与 npm latest 相同`);
      else record("版本一致", "fail", `仓库 ${pkg.version}，npm latest ${latest}`, "本地改动没发版，或发了版没提交");
    } catch {
      record("版本一致", "pass", `${uniq[0]}（npm 查询失败，跳过对比）`);
    }
  }
}

// ── 8. 文档里写的榜数与线上一致 ────────────────────────────────────────────
if (OFFLINE) {
  record("文档数字", "skip", "离线模式跳过");
} else {
  try {
    const cats = await getJson("/v1/categories");
    const total = cats.total;
    const verticals = Object.keys(cats.categories).length;
    const docsDir = join(ROOT, "docs");
    const offenders = [];

    for (const f of readdirSync(docsDir)) {
      if (!f.endsWith(".md")) continue;
      readFileSync(join(docsDir, f), "utf8").split("\n").forEach((line, i) => {
        // 表格行、计费语境、带假设/历史限定的行，都在说别的事，不是总数
        if (line.trimStart().startsWith("|")) return;

        // "最终采用 / 现状 / 当前"是在陈述今天的结论，哪怕它同时提到钱、
        // 提到日期，也必须检查。06 里的"最终采用 35 个榜 × ¥0.35/次"
        // 就因为带 ¥ 被无条件跳过，漂了整整一个版本没人发现。
        const isCurrentClaim = /最终采用|现状|当前|目前|现在/.test(line);
        if (!isCurrentClaim) {
          if (/¥|\$|预算|举例|假设|大约|曾经|历史|原为|上限|未验证|当时|早期|起初/.test(line)) return;
          // 带具体日期的行在讲演进过程（"从 36 个榜下线 7 个"），不是现状
          if (/20\d{2}-\d{2}-\d{2}|20\d{2} 年/.test(line)) return;
        }

        // 放宽到"任意 N 个榜"，靠上面对表格/计费/历史行的过滤控误报。
        // 之前只认"共 N 个榜"，而文档里实际写的是"覆盖 34 个榜"和
        // "当前共 **34 个榜**"（数字被加粗包住），一条都没匹配上——检查
        // 全绿，但什么也没看。
        for (const m of line.matchAll(/(?<![\d.,])(\d{1,3})\s*个?\*{0,2}\s*榜(?!单|数)/g)) {
          const n = Number(m[1]);
          // "每 50 榜一片""默认 3 榜"是在说参数，不是总数
          const lead = line.slice(Math.max(0, m.index - 6), m.index);
          if (/每|默认|至少|最多|不超过|第\s*$/.test(lead)) continue;
          if (n !== total && n <= 100) offenders.push(`${f}:${i + 1} 「${line.trim().slice(0, 40)}」`);
        }
        const v = /(?<![\d.])(\d)\s*个垂类(?!里)/.exec(line);
        if (v && Number(v[1]) !== verticals) {
          offenders.push(`${f}:${i + 1} 「${line.trim().slice(0, 40)}」`);
        }
      });
    }

    if (offenders.length) {
      record("文档数字", "fail", offenders.slice(0, 4).join(" | "), `线上是 ${total} 榜 / ${verticals} 垂类`);
    } else {
      record("文档数字", "pass", `docs/*.md 的总数陈述与线上一致（${total} 榜 / ${verticals} 垂类）`);
    }
  } catch (err) {
    record("文档数字", "fail", String(err.message), "检查 docs 里的榜数表述");
  }
}

// ── 汇总 ──────────────────────────────────────────────────────────────────
const failed = checks.filter((c) => c.status === "fail");
const skipped = checks.filter((c) => c.status === "skip");

if (JSON_OUT) {
  console.log(JSON.stringify({ ok: failed.length === 0, checks }, null, 2));
} else {
  console.log("");
  if (failed.length === 0) {
    console.log(`全部通过（${checks.length - skipped.length} 项${skipped.length ? `，${skipped.length} 项跳过` : ""}）`);
  } else {
    console.log(`${failed.length} 项需要处理：`);
    for (const f of failed) console.log(`  · ${f.name} — ${f.detail}`);
  }
}
process.exit(failed.length === 0 ? 0 : 1);
