/**
 * 云端 Cron 调度器（Task 4）：枚举覆盖门可执行的 tophub 榜，并发拉取上游，
 * ok 榜合并写 R2，非 ok 榜在 DO 落最小 fallback 任务。
 *
 * 边界（规格 §4.1、§9.1、§9.2）：
 * - 只枚举注册表内 watchlist 覆盖的 tophub 榜；注册表/watchlist 外的榜不调上游。
 * - 并发 4、单榜 45s 超时；Cron 不假设平台补跑遗漏槽位。
 * - 部分成功写 current 前先读既有 current 并 reconcile：只替换本轮成功榜，
 *   失败榜保留 last-good items 与原 source_fetched_at，标 degraded/stale；
 *   绝不用只含成功榜的分片覆盖其他 good 榜。
 * - 不读、不回显 TOPHUB_KEY；日志只记 hashid 与失败类别。
 */

import { BOARD_REGISTRY } from "./registry";
import { isBoardConfiguredEligible } from "./coverage-eligibility";
import type { FailureClass, HotlensTaskDO } from "./tasks-do";

export interface UpstreamResult {
  status?: number;
  error?: unknown;
  items?: unknown[];
  data?: { items?: unknown[] };
  ok?: boolean;
  raw?: unknown;
}

export interface DispatchReport {
  attempted: number;
  succeeded: number;
  fallback: Array<{ hashid: string; failure_class: FailureClass }>;
}

export interface DispatchEnv {
  TOPHUB_KEY?: string;
  SNAPSHOTS?: {
    get(key: string): Promise<{ json(): Promise<unknown> } | null>;
    put(key: string, value: string, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  };
  TASK_DO?: HotlensTaskDO;
}

const CONCURRENCY = 4;
const SINGLE_BOARD_TIMEOUT_MS = 45_000;

function classifyResult(result: UpstreamResult): FailureClass {
  if (result.error === "timeout") return "timeout";

  const errorCode =
    typeof result.error === "object" && result.error !== null &&
    typeof (result.error as { code?: unknown }).code === "number"
      ? ((result.error as { code: number }).code)
      : null;
  if (errorCode === 100300) return "http";

  if (result.status !== 200) return "http";

  const items = result.items ?? result.data?.items;
  if (!Array.isArray(items) || items.length === 0) return "schema";
  for (const item of items) {
    const record = item as { title?: unknown; url?: unknown };
    if (
      typeof record?.title !== "string" ||
      record.title.length > 2000 ||
      typeof record?.url !== "string" ||
      record.url.length > 8192 ||
      !/^https?:\/\//.test(record.url)
    ) {
      return "schema";
    }
  }
  return null;
}

/** 上游结果分类：null 表示可作为成功落盘；否则返回失败类别（§9.1）。 */
export const classifyUpstream = classifyResult;

/**
 * §5.2 run_slot：UTC 调度槽位转 Asia/Shanghai 日期 + 固定槽位标识。
 * UTC 00 → 北京 08:00 → `YYYY-MM-DD-0800`；UTC 12 → 北京 20:00 → `YYYY-MM-DD-2000`。
 * 其余时间属未定义槽位，显式抛错，不伪造槽位标签。
 */
export function deriveRunSlot(now: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(new Date(now));
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "";
  const date = `${part("year")}-${part("month")}-${part("day")}`;
  const hour = Number.parseInt(part("hour"), 10);
  if (hour === 8) return `${date}-0800`;
  if (hour === 20) return `${date}-2000`;
  throw new Error(`unsupported dispatch slot for epoch ${now}`);
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** 真实上游 fetch：Authorization 直接带 TOPHUB_KEY（无 Bearer），45s AbortController 超时。 */
export async function liveUpstreamFetch(key: string, hashid: string): Promise<UpstreamResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SINGLE_BOARD_TIMEOUT_MS);
  try {
    const response = await fetch(
      `https://api.tophubdata.com/nodes/${encodeURIComponent(hashid)}`,
      { headers: { authorization: key }, signal: controller.signal },
    );
    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = null;
    }
    return { status: response.status, raw: parsed, ...extractItems(parsed) };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, error: "timeout" };
    }
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

function extractItems(body: unknown): { items?: unknown[] } {
  if (typeof body !== "object" || body === null) return {};
  const record = body as { items?: unknown[]; data?: { items?: unknown[] } };
  return { items: record.items ?? record.data?.items };
}

async function mapPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

interface CurrentBoard {
  hashid: string;
  items: unknown[];
  source_fetched_at?: string | null;
  [key: string]: unknown;
}

interface CurrentPayload {
  schema_version?: string;
  category?: string;
  boards: CurrentBoard[];
  [key: string]: unknown;
}

async function readCurrent(env: DispatchEnv): Promise<CurrentPayload | null> {
  if (!env.SNAPSHOTS) return null;
  const object = await env.SNAPSHOTS.get("v2/sources/watch/current.json");
  if (!object) return null;
  try {
    return (await object.json()) as CurrentPayload;
  } catch {
    return null;
  }
}

async function persistMergedCurrent(
  env: DispatchEnv,
  okResults: Map<string, UpstreamResult>,
  failed: Map<string, FailureClass>,
  now: number,
  runSlot: string,
): Promise<void> {
  if (!env.SNAPSHOTS) throw new Error("SNAPSHOTS binding is not configured");
  const existing = (await readCurrent(env)) ?? { boards: [] as CurrentBoard[] };
  const boards: CurrentBoard[] = existing.boards.map((board) => {
    const outcome = failed.get(board.hashid);
    if (outcome) {
      // 失败榜保留 last-good items 与原 source_fetched_at，仅标降级/陈旧。
      return { ...board, degraded: true, stale: true, last_error: outcome };
    }
    if (okResults.has(board.hashid)) return null;
    return board;
  });
  for (const [hashid, result] of okResults) {
    if (!boards.some((board) => board?.hashid === hashid)) {
      boards.push(await buildOkEntry(hashid, result, now));
    }
  }
  const merged = boards.filter((board): board is CurrentBoard => board !== null);

  const payload = {
    schema_version: "2.0",
    category: "watch" as const,
    run_id: `cloud-${runSlot}`,
    attempted_at: new Date(now).toISOString(),
    boards: merged,
  };
  const serialized = JSON.stringify(payload);
  await env.SNAPSHOTS.put(`v2/snapshots/watch/cloud-${runSlot}.json`, serialized, {
    httpMetadata: { contentType: "application/json" },
  });
  await env.SNAPSHOTS.put("v2/sources/watch/current.json", serialized, {
    httpMetadata: { contentType: "application/json" },
  });
}

async function buildOkEntry(hashid: string, result: UpstreamResult, now: number): Promise<CurrentBoard> {
  const registered = BOARD_REGISTRY.find((board) => board.hashid === hashid);
  const items = (result.items ?? result.data?.items) ?? [];
  return {
    hashid,
    name: registered?.name,
    display: registered?.display,
    domain: registered?.domain,
    items,
    source_fetched_at: new Date(now).toISOString(),
    content_hash: await sha256Hex(JSON.stringify(items)),
  };
}

async function createFallbackTask(
  env: DispatchEnv,
  hashid: string,
  failureClass: Exclude<FailureClass, null>,
  runSlot: string,
): Promise<void> {
  if (!env.TASK_DO) return;
  await env.TASK_DO.createTask({
    job_id: `${runSlot}:watch:${hashid}`,
    source: "watch",
    hashid,
    failure_class: failureClass,
    run_slot: runSlot,
  });
}

/**
 * 调度一轮：枚举 eligible tophub 榜，并发上游拉取，分类后落 R2 或 DO fallback。
 * @param now 测试可注入的 epoch ms；生产由 scheduled 传 Date.now()。
 * @param upstreamFetch 上游调用注入；生产传 liveUpstreamFetch。
 */
export async function dispatchScheduled(
  env: DispatchEnv,
  now: number,
  upstreamFetch: (hashid: string) => Promise<UpstreamResult>,
): Promise<DispatchReport> {
  const eligible = BOARD_REGISTRY.filter((board) => isBoardConfiguredEligible("watch", board.hashid));
  const report: DispatchReport = { attempted: eligible.length, succeeded: 0, fallback: [] };
  const runSlot = deriveRunSlot(now);

  // secret 未配置：明确失败并全部落 fallback，不调用上游，也不回显 secret。
  if (!env.TOPHUB_KEY) {
    for (const board of eligible) {
      report.fallback.push({ hashid: board.hashid, failure_class: "network" });
      await createFallbackTask(env, board.hashid, "network", runSlot);
    }
    return report;
  }

  const okResults = new Map<string, UpstreamResult>();
  const failed = new Map<string, Exclude<FailureClass, null>>();

  await mapPool(eligible, CONCURRENCY, async (board) => {
    let result: UpstreamResult;
    try {
      result = await upstreamFetch(board.hashid);
    } catch {
      failed.set(board.hashid, "network");
      return;
    }
    const failure = classifyUpstream(result);
    if (failure) {
      failed.set(board.hashid, failure);
      return;
    }
    okResults.set(board.hashid, result);
  });

  if (okResults.size > 0) {
    await persistMergedCurrent(env, okResults, failed, now, runSlot);
  }

  for (const [hashid, failureClass] of failed) {
    report.fallback.push({ hashid, failure_class: failureClass });
    await createFallbackTask(env, hashid, failureClass, runSlot);
  }
  report.succeeded = okResults.size;
  return report;
}
