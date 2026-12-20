/**
 * 云端 Cron 调度器：默认每个时段为已配置的 rebang 榜建任务，交给 Mac 领取。
 * 云端并发拉取 tophub 榜，成功榜合并写 R2，失败记录在 DO，禁止自动付费重试。
 *
 * 边界（规格 §4.1、§9.1、§9.2）：
 * - 只枚举注册表内 watchlist 覆盖的 tophub 榜；注册表/watchlist 外的榜不调上游。
 * - 并发 4、单榜 45s 超时；Cron 不假设平台补跑遗漏槽位。
 * - 部分成功写 current 前先读既有 current 并 reconcile：只替换本轮成功榜，
 *   失败榜保留 last-good items 与原 source_fetched_at，标 degraded/stale；
 *   绝不用只含成功榜的分片覆盖其他 good 榜。
 * - 不回显 TOPHUB_KEY；日志只记 hashid 与失败类别。
 */

import { BOARD_REGISTRY, REGISTRY_BY_ID } from "./registry";
import { isBoardConfiguredEligible } from "./coverage-eligibility";
import { mergePublishedShard, updateCurrent, type MergeBoard, type SnapshotBucket } from "./source-current-merge";
import type { FailureClass, HotlensTaskDO } from "./tasks-do";

export interface UpstreamResult {
  status?: number;
  error?: unknown;
  items?: unknown[];
  data?: { items?: unknown[] };
  source_fetched_at?: string;
  ok?: boolean;
}

export interface DispatchReport {
  attempted: number;
  succeeded: number;
  fallback: Array<{ hashid: string; failure_class: FailureClass }>;
}

export interface DispatchEnv {
  BROWSER?: import("./browser-boards").BrowserRun;
  TOPHUB_KEY?: string;
  HOTLENS_EVENING_SCOPE?: "brief";
  HOTLENS_REBANG_MODE?: "cloud";
  SNAPSHOTS?: SnapshotBucket;
  TASK_DO?: Pick<HotlensTaskDO, "createTask">;
}

// Mirrors SERVICE_BOARDS. The dispatcher test checks parity without importing the Node archive reader.
const BRIEF_IDS = new Set<string>(["KqndgxeLl9", "DpQvNABoNE", "mproPpoq6O", "74KvxwokxM"]);
const CONCURRENCY = 4;
const SINGLE_BOARD_TIMEOUT_MS = 45_000;

function classifyResult(result: UpstreamResult): FailureClass {
  if (result.error === "timeout") return "timeout";

  if (result.error === "network") return "network";
  // 上游的余额不足、IP 限制也可能走 HTTP 200，优先检查信封的 error。
  if (result.status !== 200 || result.error) return "http";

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
    return { status: response.status, source_fetched_at: new Date().toISOString(), ...extractItems(parsed) };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, error: "timeout" };
    }
    return { ok: false, error: "network" };
  } finally {
    clearTimeout(timer);
  }
}

function extractItems(body: unknown): UpstreamResult {
  if (typeof body !== "object" || body === null) return {};
  const record = body as UpstreamResult;
  if (record.error) return { error: true };
  const items = record.items ?? record.data?.items;
  if (!Array.isArray(items)) return {};
  // 与 ops/snapshot-watchlist.mjs 的公开字段和从 1 开始的排名一致。
  return {
    items: items.map((item, i) => {
      const entry = item as Record<string, unknown> | null;
      return {
        rank: i + 1,
        title: entry?.title,
        url: entry?.url,
        extra: typeof entry?.extra === "string" ? entry.extra : "",
        description: typeof entry?.description === "string" ? entry.description : "",
      };
    }),
  };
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

async function persistMergedCurrent(
  bucket: SnapshotBucket,
  okResults: Map<string, UpstreamResult>,
  failed: Map<string, FailureClass>,
  now: number,
  runSlot: string,
): Promise<void> {
  const incoming = await Promise.all([...okResults].map(([hashid, result]) => buildOkEntry(hashid, result, now)));
  const attemptedAt = new Date(now).toISOString();
  let archived = false;
  await updateCurrent(bucket, "v2/sources/watch/current.json", async (existing) => {
    const boards = [...incoming];
    for (const { hashid } of existing?.boards ?? []) {
      const outcome = failed.get(hashid);
      if (outcome) boards.push({ hashid, items: [], last_attempt_at: attemptedAt, degraded: true, last_error: outcome });
    }
    if (!boards.length) return null;
    const payload = mergePublishedShard(existing, {
      schema_version: "2.0",
      category: "watch",
      shard: 0,
      run_id: `cloud-${runSlot}`,
      attempted_at: attemptedAt,
      counts: { attempted: okResults.size + failed.size, succeeded: okResults.size },
      boards,
    });
    if (payload === existing) return null;
    // current 冲突时只重做合并，既不重写历史快照也不重调付费上游。
    if (!archived) {
      const stored = await bucket.put(`v2/snapshots/watch/cloud-${runSlot}.json`, JSON.stringify(payload), {
        httpMetadata: { contentType: "application/json" },
        onlyIf: { etagDoesNotMatch: "*" },
      });
      if (stored === null) return null;
      archived = true;
    }
    return payload;
  });
}

async function buildOkEntry(hashid: string, result: UpstreamResult, now: number): Promise<MergeBoard> {
  const registered = REGISTRY_BY_ID[hashid];
  const items = (result.items ?? result.data?.items) ?? [];
  const fetchedAt = result.source_fetched_at ?? new Date(now).toISOString();
  return {
    hashid,
    name: registered.name,
    display: registered.display,
    domain: registered.domain,
    group: registered.primary_category,
    groups: registered.categories,
    items,
    source_fetched_at: fetchedAt,
    last_success_at: fetchedAt,
    last_attempt_at: new Date(now).toISOString(),
    degraded: false,
    stale: false,
    content_hash: await sha256Hex(JSON.stringify(items)),
  };
}

async function createSlotTask(
  tasks: Pick<HotlensTaskDO, "createTask">,
  source: "watch" | "rebang",
  hashid: string,
  failureClass: FailureClass,
  runSlot: string,
): Promise<void> {
  await tasks.createTask({
    job_id: `${runSlot}:${source}:${hashid}`,
    source,
    hashid,
    failure_class: failureClass,
    run_slot: runSlot,
  });
}

/**
 * 调度一轮：枚举 eligible tophub 榜，并发上游拉取，分类后落 R2 或 DO fallback。
 * @param now 调度槽位的 epoch ms，真实采集时间以单榜响应为准。
 * @param upstreamFetch 上游调用注入；生产传 liveUpstreamFetch。
 */
export async function dispatchScheduled(
  env: DispatchEnv,
  now: number,
  upstreamFetch: (hashid: string) => Promise<UpstreamResult>,
): Promise<DispatchReport> {
  const runSlot = deriveRunSlot(now);
  const brief = env.HOTLENS_EVENING_SCOPE === "brief" && runSlot.endsWith("-2000");
  const eligible = BOARD_REGISTRY.filter((board) =>
    (!brief || BRIEF_IDS.has(board.hashid)) && isBoardConfiguredEligible("watch", board.hashid));
  if (brief && eligible.length !== BRIEF_IDS.size) throw new Error("Incomplete brief board configuration");
  const report: DispatchReport = { attempted: eligible.length, succeeded: 0, fallback: [] };
  const tasks = env.TASK_DO;
  if (!tasks) throw new Error("TASK_DO binding is not configured");
  // Browser slots run separately. Keep Mac dispatch until explicitly cut over.
  const cloudOnly = env.HOTLENS_REBANG_MODE === "cloud" && env.BROWSER;
  for (const { hashid } of BOARD_REGISTRY) {
    if (!cloudOnly && isBoardConfiguredEligible("rebang", hashid)) {
      await createSlotTask(tasks, "rebang", hashid, null, runSlot);
    }
  }

  if (!env.SNAPSHOTS) throw new Error("SNAPSHOTS binding is not configured");
  const okResults = new Map<string, UpstreamResult>();
  const failed = new Map<string, Exclude<FailureClass, null>>();

  await mapPool(eligible, CONCURRENCY, async (board) => {
    if (!env.TOPHUB_KEY) {
      failed.set(board.hashid, "network");
      return;
    }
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

  // A failure in either storage path must not cancel the other. The same
  // slot is never automatically replayed against the metered upstream.
  const writes = await Promise.allSettled([
    persistMergedCurrent(env.SNAPSHOTS, okResults, failed, now, runSlot),
    (async () => {
      for (const [hashid, failureClass] of failed) {
        report.fallback.push({ hashid, failure_class: failureClass });
        await createSlotTask(tasks, "watch", hashid, failureClass, runSlot);
      }
    })(),
  ]);
  for (const write of writes) if (write.status === "rejected") throw write.reason;
  report.succeeded = okResults.size;
  return report;
}
