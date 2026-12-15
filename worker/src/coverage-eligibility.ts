/**
 * 覆盖门可执行集合判定（Task 3 fix round 1，供 Task 4 复用）。
 *
 * 口径与 Task 1 覆盖门一致：
 * - watch：注册表 `source === "tophub"`，即 watchlist 覆盖的 tophub 榜；
 * - rebang：注册表 `source === "rebang"` 且 `rebang.url` 已配置，即 targets
 *   覆盖且带合法采集 URL 的 rebang 榜。
 *
 * 数据来自生成的注册表（与 `registry/boards.json` 同源）；测试与
 * `ops/watchlist.json`（31）、`ops/ego/rebang-targets.json`（3）实际对账，
 * 避免集合漂移。本 helper 为纯函数，不读运行时 secret，也不把配置状态
 * 标记为 MET——真实 MET 回填由后续覆盖门任务负责。
 */

import { REGISTRY_BY_ID, type RegistryBoard } from "./registry";

export type EligibilitySource = "watch" | "rebang";

function hasConfiguredUrl(board: RegistryBoard): boolean {
  const rebang = (board as { rebang?: { url?: string } }).rebang;
  return typeof rebang?.url === "string" && rebang.url.length > 0;
}

/**
 * 纯判定：该 hashid 是否落在对应 source 的已配置可执行集合内。
 * 不在集合内（未配置 / 双 absent / 归属不符）一律返回 false，由调用方映射 422。
 */
export function isBoardConfiguredEligible(
  source: EligibilitySource,
  hashid: string,
): boolean {
  const registered = REGISTRY_BY_ID[hashid];
  if (!registered) return false;
  if (source === "watch") return registered.source === "tophub";
  return registered.source === "rebang" && hasConfiguredUrl(registered);
}
