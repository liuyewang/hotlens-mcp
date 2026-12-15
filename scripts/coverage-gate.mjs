#!/usr/bin/env node
/**
 * HotLens 采集覆盖门（Task 1 首版）。
 *
 * 对比 registry/boards.json、ops/watchlist.json、ops/ego/rebang-targets.json，
 * 为每榜产出可执行路径与桶归属：
 *   - MET：路径已实测可执行（首版恒为空，由 Task 9 dry-run 回填）
 *   - NOT MET：配置存在，但运行时实测未通过
 *   - BLOCKED：双路径均无配置，没有任何可执行路径
 *
 * 本脚本只核对配置是否存在：云端出口可达性、凭证生效状态、Ego 本机可执行性
 * 均未实测，报告中如实标注为未验证；缺失目标不补手写上游地址，不声称全量兜底。
 *
 * 用法：node scripts/coverage-gate.mjs
 * 退出码恒为 0（存在 absent / BLOCKED 不算脚本失败，门判定由报告人工复核）。
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * 规范化注册表原始条目，只保留门判定需要的字段。
 * @param {unknown[]} boards 注册表 boards 数组
 * @returns {Array<{hashid: string, name: string, source: string}>}
 */
export function loadRegistry(boards) {
  if (!Array.isArray(boards)) return [];
  return boards
    .filter((b) => b && typeof b.hashid === "string" && b.hashid.length > 0)
    .map((b) => ({
      hashid: b.hashid,
      name: typeof b.name === "string" ? b.name : "",
      source: typeof b.source === "string" ? b.source : "",
    }));
}

/**
 * 为注册表每榜计算路径覆盖与理由。
 * @param {Array<{hashid: string, name: string, source: string}>} registry
 * @param {Array<{hashid: string, origin?: string}>} watchlist
 * @param {Array<{hashid: string, url?: string}>} targets
 * @returns {CoverageRow[]}
 */
export function buildCoverage(registry, watchlist, targets) {
  if (!Array.isArray(registry)) throw new TypeError("registry must be an array");
  const watchlistSet = new Set(
    (Array.isArray(watchlist) ? watchlist : [])
      .filter((w) => w && typeof w.hashid === "string")
      .map((w) => w.hashid),
  );
  const targetMap = new Map(
    (Array.isArray(targets) ? targets : [])
      .filter((t) => t && typeof t.hashid === "string")
      .map((t) => [t.hashid, t]),
  );

  return registry.map((board) => {
    const cloud_api =
      board.source === "tophub" && watchlistSet.has(board.hashid) ? "eligible" : "absent";
    const egoTarget = targetMap.get(board.hashid);
    const ego =
      egoTarget && typeof egoTarget.url === "string" && egoTarget.url.length > 0
        ? "eligible"
        : "absent";
    const executable = cloud_api === "eligible" || ego === "eligible";

    let reason;
    if (cloud_api === "eligible" && ego === "eligible") {
      reason =
        "both paths configured; runtime reachability and local executability verification pending (Task 9)";
    } else if (cloud_api === "eligible") {
      reason =
        "cloud API path configured; runtime reachability and credential verification pending (Task 9)";
    } else if (ego === "eligible") {
      reason = "Ego path configured; local executability verification pending (Task 9)";
    } else {
      reason = "no configured collection path: absent from watchlist and rebang targets";
    }

    return { hashid: board.hashid, name: board.name, cloud_api, ego, executable, reason };
  });
}

/**
 * 桶划分：任一路径配置存在归入 NOT MET；双路径 absent 归入 BLOCKED；
 * MET 首版恒为空，仅由 Task 9 实测证据回填。
 * @param {CoverageRow[]} rows
 */
export function gateBuckets(rows) {
  if (!Array.isArray(rows)) throw new TypeError("rows must be an array");
  const met = [];
  const notMet = [];
  const blocked = [];
  for (const row of rows) {
    if (row.cloud_api === "absent" && row.ego === "absent") {
      blocked.push(row);
    } else {
      notMet.push(row);
    }
  }
  return { met, notMet, blocked };
}

function readJson(relativePath) {
  return JSON.parse(readFileSync(join(ROOT, relativePath), "utf8"));
}

function renderReport({ total, buckets, rows }) {
  const line = (row) =>
    `| ${row.hashid} | ${row.name} | ${row.cloud_api} | ${row.ego} | ${row.executable ? "yes" : "no"} | ${row.reason} |`;
  const tableRows = rows.map(line).join("\n");
  return [
    "# HotLens 采集覆盖门报告（草稿，Task 1）",
    "",
    "- 日期：2026-12-09（本地时间 CST，UTC+8）",
    "- 状态：草稿；路径实测可执行性由 Task 9 dry-run 回填，本报告首版不代表上线验收结论。",
    "- 范围：仅核对现有配置是否存在；未部署、未推送、未运行真实 Ego 采集。",
    "",
    "## 1. 输入事实（来自仓库真实配置文件）",
    "",
    `- 注册表 \`registry/boards.json\`：${total} 榜`,
    `- 云端 API 候选 \`ops/watchlist.json\`：${buckets._watchlistCount} 条`,
    `- Ego 候选 \`ops/ego/rebang-targets.json\`：${buckets._targetCount} 条`,
    "",
    "## 2. 桶计数",
    "",
    "| 桶 | 含义 | 数量 |",
    "| --- | --- | --- |",
    `| MET | 路径已实测可执行（首版恒为空，Task 9 回填） | ${buckets.met.length} |`,
    `| NOT MET | 配置存在，但运行时实测未通过 | ${buckets.notMet.length} |`,
    `| BLOCKED | 双路径均无配置，没有任何可执行路径 | ${buckets.blocked.length} |`,
    "",
    "## 3. 逐榜明细",
    "",
    "| hashid | 名称 | cloud_api | ego | executable | reason |",
    "| --- | --- | --- | --- | --- | --- |",
    tableRows,
    "",
    "## 4. 未验证声明（不得作为已实测结论引用）",
    "",
    "- Cloudflare 云端出口可达性：未验证。本任务未从 Worker / 云端环境实测上游 API 的网络可达性、DNS 与超时行为。",
    "- 内部采集凭证（TOPHUB_KEY 等）在 Cloudflare 侧是否生效：未验证；本脚本与报告均不读取、不记录任何凭证值。",
    "- Ego 本机可执行性：未验证。本任务未运行真实 Ego dry-run；目标条目在 targets 中存在不等于本机可执行。",
    "- 本报告不声称 34/34 全量兜底；未配置路径不补手写上游地址，不猜测采集端点。配置存在的榜在实测通过前一律记为 NOT MET。",
    "",
    "## 5. 回填说明（Task 9）",
    "",
    "- 云端路径 dry-run 通过后，对应榜方可由 NOT MET 移入 MET；Ego 路径本机 dry-run 通过后同理。",
    "- 双路径仍 absent 的榜保持 BLOCKED；Ego 离线、失败或页面改版时，对应 rebang 榜进入 pending/degraded，不伪造成功。",
    "",
  ].join("\n");
}

function main() {
  const registry = loadRegistry(readJson("registry/boards.json").boards);
  const watchlist = readJson("ops/watchlist.json").boards;
  const targets = readJson("ops/ego/rebang-targets.json");
  const rows = buildCoverage(registry, watchlist, targets);
  const buckets = gateBuckets(rows);
  buckets._watchlistCount = Array.isArray(watchlist) ? watchlist.length : 0;
  buckets._targetCount = Array.isArray(targets) ? targets.length : 0;

  const reportPath = join(ROOT, "docs/reports/hotlens-coverage-gate-2026-12-09.md");
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, renderReport({ total: registry.length, buckets, rows }), "utf8");

  console.log(
    `coverage gate: total=${registry.length} met=${buckets.met.length} ` +
      `notMet=${buckets.notMet.length} blocked=${buckets.blocked.length}`,
  );
  console.log(`report written: docs/reports/hotlens-coverage-gate-2026-12-09.md`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
