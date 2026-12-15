/**
 * 内部认证 HTTP 接口（Task 3）：任务轮询、claim、ack。
 *
 * 边界：
 * - 认证按角色拆分：tasks 列表/详情、claims 校验 `HOTLENS_POLL_SECRET`；acks 校验
 *   `HOTLENS_INGEST_SECRET`；常量时间比较，交叉 secret 一律 401，未配置返回 503；
 * - 校验复用规格 §6.1 口径（信封 / 归属 / 条目 / 尺寸 / 时间）；
 * - DO 串行处理回执，先检查当前租约与身份，再发布 R2，最后登记成功。
 *   存储失败保留可重试状态，重复提交可恢复中断的发布。
 * - 本模块不读取、不回显任何 secret；日志只记 hashid、条目数、失败类别。
 */

import { REGISTRY_BY_ID } from "./registry";
import { isBoardConfiguredEligible } from "./coverage-eligibility";
import { mergePublishedShard, updateCurrent, type SnapshotBucket } from "./source-current-merge";
import { FencingError, type HotlensTaskDO } from "./tasks-do";

export class ValidationError extends Error {
  readonly status = 422;
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export interface AckBoardInput {
  hashid: string;
  items: Array<{ rank: number; title: string; url: string }>;
  source_fetched_at?: string;
  last_success_at?: string;
}

export interface AckPayload {
  consumer_id: string;
  fencing_token: string;
  job_id: string;
  status: "succeeded" | "failed";
  schema_version: string;
  source: "watch" | "rebang";
  category: string;
  run_id: string;
  boards: AckBoardInput[];
  source_fetched_at?: string;
  attempted_at?: string;
  last_error?: string;
}

type InternalEnv = {
  SNAPSHOTS?: SnapshotBucket;
  HOTLENS_POLL_SECRET?: string;
  HOTLENS_INGEST_SECRET?: string;
};

export const MAX_BODY_BYTES = 5 * 1024 * 1024;
const SOURCE_REGISTRY_SOURCE: Record<string, string> = { watch: "tophub", rebang: "rebang" };

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function equalSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

/** 常量时间比较 Bearer secret；secret 未配置时调用方先返回 503。 */
export function isAuthorized(request: Request, secret: string | undefined): boolean {
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/.exec(header);
  if (!match) return false;
  return equalSecret(match[1], secret);
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function validIsoTime(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) && Date.parse(value) <= Date.now();
}

function requireBoardTime(board: AckBoardInput, field: "source_fetched_at" | "last_success_at"): void {
  const value = board[field];
  if (value === undefined || value === null) return;
  if (!validIsoTime(value)) throw new ValidationError(`board ${board.hashid} ${field} must be a valid non-future ISO string`);
}

/** 校验 ack 信封、归属、条目与时间；失败抛 ValidationError（422）。 */
export function validateAckPayload(json: unknown): AckPayload {
  if (typeof json !== "object" || json === null) {
    throw new ValidationError("ack envelope must be an object");
  }
  const body = json as Record<string, unknown>;

  if (body.schema_version !== "2.0") throw new ValidationError("schema_version must be 2.0");
  if (typeof body.run_id !== "string" || !/^[A-Za-z0-9._-]+$/.test(body.run_id)) {
    throw new ValidationError("run_id must match /^[A-Za-z0-9._-]+$/");
  }
  if (!Array.isArray(body.boards)) throw new ValidationError("boards must be an array");
  if (body.status !== "failed" && body.status !== "succeeded") throw new ValidationError("invalid ack status");
  if (body.status === "succeeded" && body.boards.length !== 1) {
    throw new ValidationError("a successful ack requires one board");
  }

  const source = body.source;
  if (source !== "watch" && source !== "rebang") throw new ValidationError("source must be watch or rebang");
  if (body.category !== source) throw new ValidationError("category must match source");

  for (const board of body.boards as AckBoardInput[]) {
    const registered = board ? REGISTRY_BY_ID[board.hashid] : undefined;
    if (!registered) throw new ValidationError(`unknown hashid: ${board?.hashid}`);
    if (registered.source !== SOURCE_REGISTRY_SOURCE[source]) {
      throw new ValidationError(`hashid ${board.hashid} does not belong to source ${source}`);
    }
    if (!isBoardConfiguredEligible(source, board.hashid)) {
      throw new ValidationError(`hashid ${board.hashid} is not in the configured executable set for ${source}`);
    }
    if (!Array.isArray(board.items) || board.items.length > 200 ||
        (body.status === "succeeded" && board.items.length === 0)) {
      throw new ValidationError(`board ${board.hashid} has an invalid items array`);
    }
    for (const item of board.items) {
      if (
        typeof item?.title !== "string" ||
        item.title.length > 2000 ||
        typeof item?.url !== "string" ||
        item.url.length > 8192 ||
        !/^https?:\/\//.test(item.url)
      ) {
        throw new ValidationError(`board ${board.hashid} contains an invalid item`);
      }
    }
    requireBoardTime(board, "source_fetched_at");
    requireBoardTime(board, "last_success_at");
  }

  for (const field of ["source_fetched_at", "attempted_at"]) {
    if (body[field] != null && !validIsoTime(body[field])) {
      throw new ValidationError(`${field} must be a valid non-future ISO string`);
    }
  }

  return {
    consumer_id: String(body.consumer_id ?? ""),
    fencing_token: String(body.fencing_token ?? ""),
    job_id: String(body.job_id ?? ""),
    status: body.status,
    schema_version: "2.0",
    source,
    category: String(body.category),
    run_id: body.run_id,
    boards: body.boards as AckBoardInput[],
    source_fetched_at: typeof body.source_fetched_at === "string" ? body.source_fetched_at : undefined,
    attempted_at: typeof body.attempted_at === "string" ? body.attempted_at : undefined,
    last_error: typeof body.last_error === "string" ? body.last_error : undefined,
  };
}

function requireAuth(request: Request, secret: string | undefined): Response | null {
  if (!secret) {
    return json({ error: true, status: 503, msg: "Secret is not configured." }, 503);
  }
  if (!isAuthorized(request, secret)) {
    return json({ error: true, status: 401, msg: "Unauthorized." }, 401);
  }
  return null;
}

export async function handleInternalTasksGet(
  request: Request,
  env: InternalEnv,
  taskDO: HotlensTaskDO,
): Promise<Response> {
  const auth = requireAuth(request, env.HOTLENS_POLL_SECRET);
  if (auth) return auth;

  const url = new URL(request.url);
  const single = url.pathname.match(/^\/internal\/tasks\/([A-Za-z0-9._:-]+)$/);
  if (single) {
    const record = await taskDO.getTask(single[1]);
    if (!record) return json({ error: true, status: 404, msg: "Task not found." }, 404);
    return json({ task: record }, 200);
  }

  const source = url.searchParams.get("source") ?? "";
  const limit = Number.parseInt(url.searchParams.get("limit") ?? "20", 10) || 20;
  const tasks = await taskDO.listEligible(source, limit, Date.now());
  return json({ tasks }, 200);
}

export async function handleInternalClaims(
  request: Request,
  env: InternalEnv,
  taskDO: HotlensTaskDO,
): Promise<Response> {
  const auth = requireAuth(request, env.HOTLENS_POLL_SECRET);
  if (auth) return auth;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: true, status: 400, msg: "Claim body must be valid JSON." }, 400);
  }

  const claims = await taskDO.claim({
    consumer_id: String(body.consumer_id ?? ""),
    source: String(body.source ?? ""),
    job_ids: Array.isArray(body.job_ids) ? (body.job_ids as string[]) : [],
    lease_ms: typeof body.lease_ms === "number" ? body.lease_ms : 300_000,
    now: Date.now(),
  });
  return json({ claims }, 200);
}

export async function handleInternalAcks(
  request: Request,
  env: InternalEnv,
  taskDO: HotlensTaskDO,
): Promise<Response> {
  const auth = requireAuth(request, env.HOTLENS_INGEST_SECRET);
  if (auth) return auth;

  const headerLength = Number(request.headers.get("content-length") ?? 0);
  if (headerLength > MAX_BODY_BYTES) {
    return json({ error: true, status: 413, msg: "Ack payload is too large." }, 413);
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    return json({ error: true, status: 413, msg: "Ack payload is too large." }, 413);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return json({ error: true, status: 400, msg: "Ack body must be valid JSON." }, 400);
  }

  let payload: AckPayload;
  try {
    payload = validateAckPayload(raw);
  } catch (error) {
    if (error instanceof ValidationError) {
      return json({ error: true, status: 422, msg: error.message }, 422);
    }
    throw error;
  }

  const existing = await taskDO.getTask(payload.job_id);
  if (!existing) return json({ error: true, status: 404, msg: "Task not found." }, 404);
  if (existing.source !== payload.source || payload.boards.some((board) => board.hashid !== existing.hashid)) {
    return json({ error: true, status: 422, msg: "Ack does not match claimed board." }, 422);
  }

  if (existing.status === "succeeded" && payload.status === "succeeded" &&
      payload.fencing_token === `${payload.consumer_id}:${existing.fencing_version}`) {
    return json({ stored: true, job_id: existing.job_id, result_ref: existing.result_ref }, 200);
  }

  if (
    existing.status !== "claimed" ||
    existing.owner_id !== payload.consumer_id ||
    payload.fencing_token !== `${existing.owner_id}:${existing.fencing_version}` ||
    !existing.lease_deadline || Date.parse(existing.lease_deadline) <= Date.now()
  ) {
    return json({ error: true, status: 409, msg: "Claim expired or fencing token mismatch." }, 409);
  }

  // 失败 ack：不落任何 R2（快照与 current 都不写），只在 DO 记 last_error；
  // 本轮失败榜沿用 last-good，不得用空榜覆盖 good 榜（§9.1）。
  if (payload.status === "failed") {
    try {
      await taskDO.ack({
        consumer_id: payload.consumer_id,
        fencing_token: payload.fencing_token,
        job_id: payload.job_id,
        status: "failed",
        result_ref: null,
        content_hash: null,
        last_error: payload.last_error,
      });
    } catch (error) {
      if (error instanceof FencingError) {
        return json({ error: true, status: 409, msg: "Fencing token mismatch." }, 409);
      }
      throw error;
    }
    return json({ stored: false, job_id: payload.job_id, status: "failed" }, 200);
  }

  if (!env.SNAPSHOTS) {
    return json({ error: true, status: 503, msg: "Snapshot storage is not configured." }, 503);
  }

  // 同一租约重试沿用原始采集时间。重新领取后使用独立键，即使上次发布中断也不覆盖历史。
  const runId = existing.fencing_version === 1
    ? payload.run_id
    : `${payload.run_id}.attempt-${existing.fencing_version}`;
  const snapshotKey = `v2/snapshots/${payload.source}/${runId}.json`;
  const processingNow = new Date().toISOString();
  const board = payload.boards[0];
  const registered = REGISTRY_BY_ID[board.hashid];
  // 缺少采集时间的旧客户端最多采用本次领取时间，不能因网络延迟而赢过新数据。
  const fetched = board.source_fetched_at ?? payload.source_fetched_at ?? payload.attempted_at ?? existing.updated_at;
  const contentHash = await sha256Hex(JSON.stringify(board.items));
  let snapshotPayload = {
    schema_version: "2.0",
    category: payload.category,
    run_id: runId,
    boards: [{
      hashid: board.hashid,
      name: registered.name,
      display: registered.display,
      domain: registered.domain,
      items: board.items,
      content_hash: contentHash,
      source_fetched_at: fetched,
      last_success_at: board.last_success_at ?? fetched,
      last_attempt_at: payload.attempted_at ?? fetched,
    }],
    received_at: processingNow,
  };
  try {
    const created = await env.SNAPSHOTS.put(snapshotKey, JSON.stringify(snapshotPayload), {
      httpMetadata: { contentType: "application/json" },
      onlyIf: { etagDoesNotMatch: "*" },
    });
    if (created === null) {
      const object = await env.SNAPSHOTS.get(snapshotKey);
      if (!object) throw new Error("Snapshot not readable");
      const stored = await object.json() as typeof snapshotPayload;
      const previous = stored.boards[0];
      if (stored.boards.length !== 1 || previous.hashid !== board.hashid ||
          previous.content_hash !== contentHash || previous.source_fetched_at !== fetched) {
        return json({ error: true, status: 409, msg: "Snapshot run_id already used." }, 409);
      }
      snapshotPayload = stored;
    }
  } catch (error) {
    console.info("HotLens internal ack snapshot write failed", JSON.stringify({ job_id: payload.job_id }));
    return json({ error: true, status: 503, msg: "Snapshot write failed." }, 503);
  }

  const currentKey = `v2/sources/${payload.source}/current.json`;
  try {
    await updateCurrent(env.SNAPSHOTS, currentKey, (current) =>
      mergePublishedShard(current, {
        schema_version: "2.0",
        category: payload.category,
        shard: 0,
        run_id: runId,
        attempted_at: snapshotPayload.boards[0].last_attempt_at,
        counts: { attempted: 1, succeeded: 1 },
        boards: snapshotPayload.boards,
      })
    );
  } catch {
    console.info("HotLens internal ack current update failed", JSON.stringify({ job_id: payload.job_id }));
    return json({ error: true, status: 503, msg: "Current snapshot update failed." }, 503);
  }

  // R2 发布成功后才能将任务改为终态。
  try {
    await taskDO.ack({
      consumer_id: payload.consumer_id,
      fencing_token: payload.fencing_token,
      job_id: payload.job_id,
      status: payload.status,
      result_ref: snapshotKey,
      content_hash: contentHash,
      last_error: payload.last_error,
    });
  } catch (error) {
    if (error instanceof FencingError) {
      return json({ error: true, status: 409, msg: "Fencing token mismatch." }, 409);
    }
    throw error;
  }

  return json({ stored: true, job_id: payload.job_id, result_ref: snapshotKey }, 200);
}
