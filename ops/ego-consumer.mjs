// Mac 消费者（Task 5）：轮询内部任务接口，claim 后跑本机 Ego 抓取，归一后 ack。
//
// 用法：
//   node ops/ego-consumer.mjs --once          # 正常模式：poll → claim → ego → ack
//   node ops/ego-consumer.mjs --once --dry    # 纯 dry：本机抓取归一，不 poll/claim/ack/写 R2
//
// 环境变量：
//   HOTLENS_POLL_SECRET      内部接口 Bearer 凭证（正常模式必填）
//   HOTLENS_INGEST_URL       内部接口 base URL（正常模式必填）
//   HOTLENS_INGEST_SECRET    既有 ingest 凭证（保留兼容；本接口不再复用上游 key）
//
// 边界：本脚本不打印 secret / Authorization 头；失败隔离在单任务粒度；
// 离线时不重试样例列表，避免重试风暴。

import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { buildSourceShard } from "./lib/snapshot-contract.mjs";

const TARGETS_URL = new URL("./ego/rebang-targets.json", import.meta.url);
const FETCH_SCRIPT_URL = new URL("./ego/consumer-fetch.js", import.meta.url);
const EGO_BIN_DEFAULT = `${homedir()}/.local/bin/ego-browser`;
const LEASE_MS = 300_000;
const EGO_TIMEOUT_MS = 240_000;

/** 读取或创建持久化 consumer-id（`~/.hotlens/consumer-id`）。 */
export function loadOrCreateConsumerId(home) {
  const dir = home;
  mkdirSync(dir, { recursive: true });
  const idPath = `${dir}/consumer-id`;
  try {
    const existing = readFileSync(idPath, "utf8").trim();
    if (existing) return existing;
  } catch {
    /* fall through to create */
  }
  const id = randomUUID();
  writeFileSync(idPath, id, { mode: 0o600 });
  return id;
}

async function requestJson(fetchImpl, base, secret, path, body) {
  const response = await fetchImpl(`${base}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      authorization: `Bearer ${secret}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`upstream ${path} returned ${response.status}`);
  return response.json();
}

/** 轮询 eligible 任务；返回任务记录数组。 */
export async function fetchEligible(base, secret, source, fetchImpl = fetch) {
  const body = await requestJson(fetchImpl, base, secret, `/internal/tasks?source=${encodeURIComponent(source)}&status=eligible`);
  return Array.isArray(body.tasks) ? body.tasks : [];
}

/** 批量 claim；返回被认领的任务结果数组。 */
export async function claimTasks(base, secret, claimBody, fetchImpl = fetch) {
  const body = await requestJson(fetchImpl, base, secret, "/internal/claims", claimBody);
  return Array.isArray(body.claims) ? body.claims : [];
}

/** 提交 ack；返回解析后的 JSON 响应。 */
export async function ackResult(base, secret, ackBody, fetchImpl = fetch) {
  return requestJson(fetchImpl, base, secret, "/internal/acks", ackBody);
}

/**
 * 跑单目标 Ego 抓取，返回归一前的原始榜记录。
 * 子进程超时按失败 ack 处理；产物文件缺失同样记失败。
 */
export function runEgoFetch(target, egoBin, home, execImpl = execFileSync) {
  rmSync(`${home}/consumer/consumer-latest.json`, { force: true });
  const script = readFileSync(FETCH_SCRIPT_URL, "utf8");
  execImpl(egoBin, ["nodejs"], {
    input: script,
    timeout: EGO_TIMEOUT_MS,
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, HOTLENS_TARGET: target.hashid, HOTLENS_HOME: home },
  });
  const out = JSON.parse(readFileSync(`${home}/consumer/consumer-latest.json`, "utf8"));
  const board = (out.boards ?? []).find((entry) => entry.hashid === target.hashid);
  return board ?? { hashid: target.hashid, items: [], error: "ego produced no board for target" };
}

function validateBoard(board) {
  if (!Array.isArray(board.items) || board.items.length === 0) {
    throw new Error("collector returned no usable items");
  }
  for (const item of board.items) {
    if (
      typeof item?.title !== "string" ||
      item.title.length > 2000 ||
      typeof item?.url !== "string" ||
      item.url.length > 8192 ||
      !/^https?:\/\//.test(item.url)
    ) {
      throw new Error("board contains an invalid item");
    }
  }
}

function sanitizeError(error) {
  const message = error instanceof Error ? error.message : String(error);
  // 不回传上游密钥；错误消息只保留类别描述。
  return message.replace(/Bearer\s+\S+/g, "Bearer <redacted>").slice(0, 500);
}

function readTargets() {
  return JSON.parse(readFileSync(TARGETS_URL, "utf8"));
}

async function runOnce({ env, fetchImpl, execImpl, home, logs, onAck }) {
  const base = (env.HOTLENS_INGEST_URL ?? "https://api.hotlens.ai").replace(/\/+$/, "");
  const pollSecret = env.HOTLENS_POLL_SECRET;
  const ingestSecret = env.HOTLENS_INGEST_SECRET;

  let eligible;
  try {
    eligible = await fetchEligible(base, pollSecret, "rebang", fetchImpl);
  } catch (error) {
    logs.push(`[consumer] poll failed: ${sanitizeError(error)}`);
    return { exitCode: 1 };
  }
  if (eligible.length === 0) {
    logs.push("[consumer] no eligible rebang tasks");
    return { exitCode: 0 };
  }

  const consumerId = loadOrCreateConsumerId(home);
  let claims;
  try {
    claims = await claimTasks(base, pollSecret, {
      consumer_id: consumerId,
      source: "rebang",
      job_ids: eligible.map((task) => task.job_id),
      lease_ms: LEASE_MS,
    }, fetchImpl);
  } catch (error) {
    logs.push(`[consumer] claim failed: ${sanitizeError(error)}`);
    return { exitCode: 1 };
  }

  const eligibleById = new Map(eligible.map((task) => [task.job_id, task]));
  const targetsByHashid = new Map(readTargets().map((target) => [target.hashid, target]));

  for (const claim of claims) {
    const task = eligibleById.get(claim.job_id);
    const target = task ? targetsByHashid.get(task.hashid) : undefined;
    const ackBody = {
      consumer_id: consumerId,
      fencing_token: claim.fencing_token,
      job_id: claim.job_id,
      status: "succeeded",
      schema_version: "2.0",
      source: "rebang",
      category: "rebang",
      run_id: `consumer-${claim.job_id.replace(/[^A-Za-z0-9._-]/g, ".")}`,
      boards: [],
    };
    try {
      if (!target) throw new Error(`no configured target for ${task?.hashid}`);
      const raw = runEgoFetch(target, env.EGO_BIN ?? EGO_BIN_DEFAULT, home, execImpl);
      validateBoard(raw);
      const completedAt = new Date().toISOString();
      ackBody.boards = [{
        hashid: target.hashid,
        items: raw.items,
        source_fetched_at: typeof raw.source_fetched_at === "string" ? raw.source_fetched_at : completedAt,
        last_success_at: typeof raw.last_success_at === "string" ? raw.last_success_at : completedAt,
      }];
      await ackResult(base, ingestSecret, ackBody, fetchImpl);
      onAck?.(ackBody);
      logs.push(`[consumer] ${target.hashid}: ${raw.items.length} items acked`);
    } catch (error) {
      ackBody.status = "failed";
      ackBody.last_error = sanitizeError(error);
      try {
        await ackResult(base, ingestSecret, ackBody, fetchImpl);
      } catch (ackError) {
        logs.push(`[consumer] ack failed for ${claim.job_id}: ${sanitizeError(ackError)}`);
      }
      onAck?.(ackBody);
      logs.push(`[consumer] ${target?.hashid ?? claim.job_id}: failed ${ackBody.last_error}`);
    }
  }
  return { exitCode: 0 };
}

async function runDry({ env, execImpl, home, logs }) {
  const targets = readTargets();
  mkdirSync(`${home}/consumer`, { recursive: true });
  rmSync(`${home}/consumer/consumer-latest.json`, { force: true });

  const script = readFileSync(FETCH_SCRIPT_URL, "utf8");
  execImpl(env.EGO_BIN ?? EGO_BIN_DEFAULT, ["nodejs"], {
    input: script,
    timeout: EGO_TIMEOUT_MS,
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, HOTLENS_HOME: home },
  });

  let fetched;
  try {
    fetched = JSON.parse(readFileSync(`${home}/consumer/consumer-latest.json`, "utf8"));
  } catch {
    fetched = { boards: [] };
  }
  const shard = buildSourceShard({
    category: "rebang",
    shard: 0,
    runId: `dry-${Date.now()}`,
    attemptedAt: new Date().toISOString(),
    publishedAt: new Date().toISOString(),
    candidates: fetched.boards ?? [],
    previous: null,
  });
  writeFileSync(`${home}/consumer/consumer-latest.json`, JSON.stringify(shard, null, 2));
  logs.push(`[consumer:dry] ${shard.counts.succeeded}/${shard.counts.attempted} boards normalized`);
  return { exitCode: 0 };
}

/**
 * 消费者主入口（可测试注入）。
 * @param argv 命令行参数；env 环境变量；fetchImpl/execImpl 测试替身；home 主目录。
 */
export async function runConsumer({ argv = [], env = process.env, fetchImpl = fetch, execImpl = execFileSync, home, onAck } = {}) {  const logs = [];
  const homeDir = home ?? `${homedir()}/.hotlens`;
  const dry = argv.includes("--dry");
  const unknown = argv.filter((arg) => arg !== "--once" && arg !== "--dry");
  if (unknown.length > 0) {
    logs.push(`[consumer] unknown argument: ${unknown[0]}`);
    return { exitCode: 2, logs };
  }

  if (dry) {
    const result = await runDry({ env, execImpl, home: homeDir, logs });
    return { ...result, logs };
  }

  const missing = ["HOTLENS_POLL_SECRET", "HOTLENS_INGEST_URL", "HOTLENS_INGEST_SECRET"].filter(
    (key) => !env[key],
  );
  if (missing.length > 0) {
    logs.push(`[consumer] missing credentials: ${missing.join(", ")}`);
    return { exitCode: 2, logs };
  }

  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    const result = await runOnce({ env, fetchImpl, execImpl, home: homeDir, logs, onAck });
    return { ...result, logs };
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// CLI 入口：仅在直接执行本文件时跑一次。
const invokedDirectly = process.argv[1] && process.argv[1].endsWith("ego-consumer.mjs");
if (invokedDirectly) {
  const result = await runConsumer({ argv: process.argv.slice(2), env: process.env });
  process.exit(result.exitCode);
}
