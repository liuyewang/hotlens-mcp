/**
 * 内部认证 HTTP 接口（Task 3）：任务轮询、claim、ack。
 *
 * 边界：
 * - 认证按角色拆分：tasks 列表/详情、claims 校验 `HOTLENS_POLL_SECRET`；acks 校验
 *   `HOTLENS_INGEST_SECRET`；常量时间比较，交叉 secret 一律 401，未配置返回 503；
 * - 校验复用规格 §6.1 口径（信封 / 归属 / 条目 / 尺寸 / 时间）；
 * - 成功 ack 的 R2 写入顺序：先写不可变快照（未被 current 引用），再由 DO 原子
 *   校验 fencing 并落 succeeded，最后写 current；current 写失败保留旧 last-good，
 *   不返回成功。DO 与 R2 之间不存在分布式事务，本顺序不假设二者原子提交。
 * - 本模块不读取、不回显任何 secret；日志只记 hashid、条目数、失败类别。
 */

import { REGISTRY_BY_ID } from "./registry";
import { isBoardConfiguredEligible } from "./coverage-eligibility";
import { mergeCurrentBoards } from "./source-current-merge";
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
  SNAPSHOTS?: {
    get(key: string): Promise<{ json(): Promise<unknown> } | null>;
    put(key: string, value: string, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  };
  HOTLENS_POLL_SECRET?: string;
  HOTLENS_INGEST_SECRET?: string;
};

const MAX_BODY_BYTES = 5 * 1024 * 1024;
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
    if (!Array.isArray(board.items) || board.items.length > 200) {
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

  const optionalTime = body.source_fetched_at ?? body.attempted_at;
  if (!validIsoTime(optionalTime)) {
    if (optionalTime !== undefined && optionalTime !== null) {
      throw new ValidationError("source time must be a valid ISO string");
    }
  }

  return {
    consumer_id: String(body.consumer_id ?? ""),
    fencing_token: String(body.fencing_token ?? ""),
    job_id: String(body.job_id ?? ""),
    status: body.status === "failed" ? "failed" : "succeeded",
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

  // 1. 先写不可变快照键（尚未被 current 引用）。
  const snapshotKey = `v2/snapshots/${payload.source}/${payload.run_id}.json`;
  const processingNow = new Date().toISOString();
  const fallbackTime = payload.source_fetched_at ?? payload.attempted_at ?? processingNow;
  const snapshotPayload = {
    schema_version: "2.0",
    category: payload.category,
    run_id: payload.run_id,
    boards: await Promise.all(
      payload.boards.map(async (board) => {
        const registered = REGISTRY_BY_ID[board.hashid];
        const sourceFetchedAt = board.source_fetched_at ?? fallbackTime;
        return {
          hashid: board.hashid,
          name: registered.name,
          display: registered.display,
          domain: registered.domain,
          items: board.items,
          content_hash: await sha256Hex(JSON.stringify(board.items)),
          source_fetched_at: sourceFetchedAt,
          last_success_at: board.last_success_at ?? board.source_fetched_at ?? fallbackTime,
          last_attempt_at: processingNow,
        };
      }),
    ),
    received_at: processingNow,
  };
  try {
    await env.SNAPSHOTS.put(snapshotKey, JSON.stringify(snapshotPayload), {
      httpMetadata: { contentType: "application/json" },
    });
  } catch (error) {
    console.info("HotLens internal ack snapshot write failed", JSON.stringify({ job_id: payload.job_id }));
    return json({ error: true, status: 503, msg: "Snapshot write failed." }, 503);
  }

  // 2. DO 原子校验 fencing 并落 succeeded；不通过绝不写 current。
  try {
    await taskDO.ack({
      consumer_id: payload.consumer_id,
      fencing_token: payload.fencing_token,
      job_id: payload.job_id,
      status: payload.status,
      result_ref: snapshotKey,
      content_hash: snapshotPayload.boards[0]?.content_hash ?? null,
      last_error: payload.last_error,
    });
  } catch (error) {
    if (error instanceof FencingError) {
      return json({ error: true, status: 409, msg: "Fencing token mismatch." }, 409);
    }
    throw error;
  }

  // 3. 最后写 current：读既有 current 合并，只替换本轮成功榜；
  //    失败保留旧 last-good，不返回成功。
  const currentKey = `v2/sources/${payload.source}/current.json`;
  let existingCurrent: unknown = null;
  try {
    const object = await env.SNAPSHOTS.get(currentKey);
    existingCurrent = object ? await object.json() : null;
  } catch (error) {
    console.info("HotLens internal ack current read failed", JSON.stringify({ job_id: payload.job_id }));
    return json({ error: true, status: 503, msg: "Current snapshot read failed." }, 503);
  }
  const merged = mergeCurrentBoards(
    existingCurrent as Parameters<typeof mergeCurrentBoards>[0],
    snapshotPayload.boards,
  );
  try {
    await env.SNAPSHOTS.put(currentKey, JSON.stringify(merged), {
      httpMetadata: { contentType: "application/json" },
    });
  } catch (error) {
    console.info("HotLens internal ack current write failed", JSON.stringify({ job_id: payload.job_id }));
    return json({ error: true, status: 503, msg: "Current snapshot write failed." }, 503);
  }

  return json({ stored: true, job_id: payload.job_id, result_ref: snapshotKey }, 200);
}
