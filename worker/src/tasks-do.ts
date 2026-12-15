/**
 * HotLens 采集任务协调 Durable Object（Task 2 状态机）。
 *
 * 职责边界（规格 §5）：
 * - 只在 DO 事务存储内维护任务记录、lease、fencing 版本与重试退避；
 * - 不在 DO 内写 R2 / KV，快照落盘由调用方（Task 3/4）完成；
 * - 不依赖 Queues 原生重试，指数退避与抖动在应用侧实现。
 *
 * 时间字段约定：方法入参 `now` 为 epoch ms；落库的 lease_deadline /
 * next_attempt_at / created_at / updated_at / finished_at 一律存 ISO 字符串，
 * 比较时显式 Date.parse 转回 ms，不在两种格式间隐式转换。
 */

export type TaskStatus = "pending" | "claimed" | "succeeded" | "failed" | "expired";
export type FailureClass = "network" | "http" | "timeout" | "schema" | "coverage" | null;

export interface TaskRecord {
  job_id: string;
  source: string;
  hashid: string;
  failure_class: FailureClass;
  status: TaskStatus;
  owner_id: string | null;
  fencing_version: number;
  lease_deadline: string | null;
  attempts: number;
  max_attempts: number;
  next_attempt_at: string | null;
  result_ref: string | null;
  content_hash: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

export interface ClaimResult {
  job_id: string;
  fencing_token: string;
  lease_deadline: string | null;
  attempts: number;
  next_attempt_at: string | null;
}

export interface ClaimInput {
  consumer_id: string;
  source: string;
  job_ids: string[];
  lease_ms: number;
  now: number;
}

export interface AckInput {
  consumer_id: string;
  fencing_token: string;
  job_id: string;
  status: "succeeded" | "failed";
  result_ref?: string;
  content_hash?: string;
  last_error?: string;
}

/** 409 语义：fencing 不匹配（旧 owner 在租约过期后回写新 owner 的结果）。Task 3 映射 HTTP。 */
export class FencingError extends Error {
  readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = "FencingError";
  }
}

/** DO storage 使用到的最小接口；真实 DurableObjectState.storage 提供同构事务方法。 */
interface TaskStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
  list<T = unknown>(options?: { prefix?: string }): Promise<Map<string, T>>;
  setAlarm?(ms: number): void | Promise<void>;
}

interface TaskDOState {
  storage: TaskStorage;
}

interface TaskEnv {
  TASK_MAX_ATTEMPTS?: number;
}

const DEFAULT_LEASE_MS = 300_000; // 5 分钟，与消费者轮询间隔对齐
const MAX_LEASE_MS = 12 * 60 * 60 * 1_000; // 12h 上限
const BASE_DELAY_MS = 30_000; // 30s * 2^(attempts-1)
const MAX_DELAY_MS = 24 * 60 * 60 * 1_000; // 24h cap
const DEFAULT_MAX_ATTEMPTS = 5;
// A browser can only capture the current ranking. Do not replay missed
// snapshots after the next twice-daily collection window.
const TASK_TTL_MS = 12 * 60 * 60 * 1000;
const overdue = (r: TaskRecord, now: number) => now >= Date.parse(r.created_at) + TASK_TTL_MS;

const taskKey = (job_id: string) => `task:${job_id}`;
const toIso = (ms: number) => new Date(ms).toISOString();

/** 指数退避，±20% 抖动，24h 封顶。 */
function backoffDelayMs(attempts: number): number {
  const base = BASE_DELAY_MS * 2 ** (attempts - 1);
  const capped = Math.min(MAX_DELAY_MS, base);
  const jitter = 0.8 + Math.random() * 0.4;
  return Math.round(capped * jitter);
}

/**
 * 错误落库前清洗：剥离实际日志/错误输出中常见的密钥形态（Bearer 头、JSON 字段、
 * URL query、env 导出/赋值）；DO 与记录永不保存任何 secret 值。
 */
function sanitizeError(message?: string | null): string | null {
  if (message === null || message === undefined) return null;
  return String(message)
    // Authorization: Bearer <token> / 裸 Bearer <token>
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    // JSON 字段："token": "value" / "key": "value" / "secret": "value"
    .replace(/"(secret|token|key|password)"\s*:\s*"[^"]*"/gi, '"$1": "[redacted]"')
    // URL query：?key=value / &token=value / &secret=value
    .replace(/([?&](?:secret|token|key|password)=)[^&\s"']*/gi, "$1[redacted]")
    // env 导出/赋值：export TOPHUB_KEY=value、SECRET=value
    .replace(/\b(?:export\s+)?[A-Za-z0-9_]*(?:SECRET|TOKEN|KEY|PASSWORD)[A-Za-z0-9_]*\s*=\s*\S+/gi, (match) =>
      match.replace(/=\S+$/, "=[redacted]"),
    )
    // 普通词赋值：token=value / secret=value
    .replace(/\b(secret|token|key|password)\s*=\s*\S+/gi, "$1=[redacted]")
    // 散文裸值：keyword 后随高熵值（≥8 位）；短普通词不清洗，避免误伤正文
    .replace(/\b(secret|token|key|password)\s+([A-Za-z0-9._~/-]{8,})/gi, "$1 [redacted]")
    .slice(0, 500);
}

export class HotlensTaskDO {
  private readonly storage: TaskStorage;
  private readonly env: TaskEnv;

  constructor(state: TaskDOState, env: TaskEnv) {
    this.storage = state.storage;
    this.env = env ?? {};
  }

  /** 幂等创建：同 job_id 重复创建返回原记录，不覆盖、不重复入队。 */
  async createTask(input: {
    job_id: string;
    source: string;
    hashid: string;
    failure_class: FailureClass;
    run_slot: string;
  }, { terminal = false } = {}): Promise<TaskRecord> {
    const key = taskKey(input.job_id);
    const existing = await this.storage.get<TaskRecord>(key);
    if (existing) return existing;

    const now = Date.now();
    const record: TaskRecord = {
      job_id: input.job_id,
      source: input.source,
      hashid: input.hashid,
      failure_class: input.failure_class,
      status: terminal ? "failed" : "pending",
      owner_id: null,
      fencing_version: 0,
      lease_deadline: null,
      attempts: 0,
      max_attempts: this.env.TASK_MAX_ATTEMPTS ?? DEFAULT_MAX_ATTEMPTS,
      next_attempt_at: null,
      result_ref: null,
      content_hash: null,
      last_error: null,
      created_at: toIso(now),
      updated_at: toIso(now),
      finished_at: terminal ? toIso(now) : null,
    };
    await this.storage.put(key, record);
    return record;
  }

  /**
   * 原子 claim：DO 单线程串行 CAS。仅无有效 owner 或租约已过期的记录可被抢占；
   * 成功后 fencing_version 递增、attempts+1、写入新 owner 与 lease_deadline。
   */
  async claim(input: ClaimInput): Promise<ClaimResult[]> {
    const results: ClaimResult[] = [];
    for (const job_id of input.job_ids) {
      const record = await this.storage.get<TaskRecord>(taskKey(job_id));
      if (!record || record.source !== input.source) continue;
      if (record.status !== "pending" && record.status !== "claimed") continue;

      const leaseLive =
        record.status === "claimed" &&
        record.lease_deadline !== null &&
        Date.parse(record.lease_deadline) > input.now;
      if (leaseLive) continue;
      if (overdue(record, input.now) || record.attempts >= record.max_attempts) {
        record.status = overdue(record, input.now) ? "expired" : "failed";
        record.owner_id = record.lease_deadline = null;
        record.finished_at = record.updated_at = toIso(input.now);
        await this.storage.put(taskKey(job_id), record);
        continue;
      }

      const backoffPending =
        record.next_attempt_at !== null && Date.parse(record.next_attempt_at) > input.now;
      if (backoffPending) continue;

      record.fencing_version += 1;
      record.attempts += 1;
      record.owner_id = input.consumer_id;
      const leaseMs = Math.min(Math.max(input.lease_ms ?? DEFAULT_LEASE_MS, 0), MAX_LEASE_MS);
      record.lease_deadline = toIso(input.now + leaseMs);
      record.status = "claimed";
      record.next_attempt_at = null;
      record.updated_at = toIso(input.now);
      await this.storage.put(taskKey(job_id), record);

      results.push({
        job_id,
        fencing_token: `${record.owner_id}:${record.fencing_version}`,
        lease_deadline: record.lease_deadline,
        attempts: record.attempts,
        next_attempt_at: record.next_attempt_at,
      });
    }
    if (results.length) await this.scheduleAlarm();
    return results;
  }

  /**
   * ack：fencing 校验不匹配抛 FencingError（409 语义，Task 3 映射 HTTP）。
   * 终态保护：failed (dead) 拒绝任何迟到 ack，不得被复活；succeeded 重复 ack
   * 幂等返回原结果，不重写 last-good。终态记录释放 owner 与 lease。
   */
  async ack(input: AckInput): Promise<TaskRecord> {
    const record = await this.storage.get<TaskRecord>(taskKey(input.job_id));
    if (!record) throw new Error(`task not found: ${input.job_id}`);

    // 终态 dead：迟到的成功/失败 ack 一律拒绝（409），防止旧 owner 回写复活。
    if (record.status === "failed" || record.status === "expired") {
      throw new FencingError(`terminal ${record.status} task cannot be acked`);
    }

    // 成功幂等先于 fencing：已 succeeded 记录重复 ack 返回原结果，不重写 result_ref。
    if (record.status === "succeeded") return record;

    const expectedToken = `${record.owner_id ?? ""}:${record.fencing_version}`;
    if (record.owner_id !== input.consumer_id || input.fencing_token !== expectedToken) {
      throw new FencingError("fencing token mismatch");
    }

    const now = Date.now();
    if (input.status === "succeeded") {
      record.status = "succeeded";
      record.owner_id = null;
      record.lease_deadline = null;
      record.result_ref = input.result_ref ?? record.result_ref;
      record.content_hash = input.content_hash ?? record.content_hash;
      record.finished_at = toIso(now);
    } else {
      record.last_error = sanitizeError(input.last_error);
      if (record.attempts >= record.max_attempts) {
        record.status = "failed";
        record.owner_id = null;
        record.lease_deadline = null;
        record.finished_at = toIso(now);
      } else {
        record.status = "pending";
        record.owner_id = null;
        record.lease_deadline = null;
        record.next_attempt_at = toIso(now + backoffDelayMs(record.attempts));
      }
    }
    record.updated_at = toIso(now);
    await this.storage.put(taskKey(input.job_id), record);
    return record;
  }

  async getTask(job_id: string): Promise<TaskRecord | null> {
    const record = await this.storage.get<TaskRecord>(taskKey(job_id));
    return record ?? null;
  }

  private async currentTasks(): Promise<Map<string, TaskRecord>> {
    // Avoid scanning all historical results on every Mac poll.
    const slot = await this.storage.get<string>("latest-slot");
    return this.storage.list<TaskRecord>({ prefix: slot ? `task:${slot}:` : "task:" });
  }

  /** 可被 claim 的任务：排除终态、活跃租约与退避未到点的记录。 */
  async listEligible(source: string, limit: number, now: number): Promise<TaskRecord[]> {
    const all = await this.currentTasks();
    const eligible = [...all.values()].filter((record) => {
      if (record.source !== source || overdue(record, now) || record.attempts >= record.max_attempts) return false;
      if (record.status === "succeeded" || record.status === "failed" || record.status === "expired") {
        return false;
      }
      if (
        record.status === "claimed" &&
        record.lease_deadline !== null &&
        Date.parse(record.lease_deadline) > now
      ) {
        return false;
      }
      if (record.next_attempt_at !== null && Date.parse(record.next_attempt_at) > now) {
        return false;
      }
      return true;
    });
    eligible.sort((a, b) => (a.next_attempt_at ?? "").localeCompare(b.next_attempt_at ?? ""));
    return eligible.slice(0, limit);
  }

  /** Alarm 回收过期租约：未超 max 回 pending 并按退避设 next_attempt_at；超 max 置 failed。 */
  async alarm(now: number = Date.now()): Promise<void> {
    const all = await this.currentTasks();
    for (const record of all.values()) {
      if (record.status !== "claimed") continue;
      if (record.lease_deadline === null || Date.parse(record.lease_deadline) > now) continue;

      if (record.attempts >= record.max_attempts) {
        record.status = "failed";
        record.owner_id = null;
        record.lease_deadline = null;
        record.last_error = sanitizeError("lease expired: max attempts reached");
        record.finished_at = toIso(Date.now());
      } else {
        record.status = "pending";
        record.owner_id = null;
        record.lease_deadline = null;
        record.next_attempt_at = toIso(now + backoffDelayMs(record.attempts));
      }
      record.updated_at = toIso(now);
      await this.storage.put(taskKey(record.job_id), record);
    }
    await this.scheduleAlarm();
  }

  private async scheduleAlarm(): Promise<void> {
    if (!this.storage.setAlarm) return;
    const tasks = await this.currentTasks();
    let next = Infinity;
    for (const task of tasks.values()) {
      if (task.status === "claimed" && task.lease_deadline) {
        next = Math.min(next, Date.parse(task.lease_deadline));
      }
    }
    if (Number.isFinite(next)) await this.storage.setAlarm(next);
  }
}
