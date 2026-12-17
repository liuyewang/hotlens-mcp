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
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { buildSourceShard } from "./lib/snapshot-contract.mjs";

const TARGETS_URL = new URL("./ego/rebang-targets.json", import.meta.url);
const FETCH_SCRIPT_URL = new URL("./ego/consumer-fetch.js", import.meta.url);
const EGO_BIN_DEFAULT = `${homedir()}/.local/bin/ego-browser`;
const LEASE_MS = 300_000;
const EGO_TIMEOUT_MS = 240_000;
const REQUEST_TIMEOUT_MS = 15_000;
const RETRYABLE_POLL_ERRORS = new Set(["UND_ERR_SOCKET", "ECONNRESET", "UND_ERR_CONNECT_TIMEOUT", "ETIMEDOUT", "TimeoutError"]);
const PUBLIC_ERROR_CODES = new Set([
  ...RETRYABLE_POLL_ERRORS, "ENETUNREACH", "EHOSTUNREACH", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN",
  "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID",
]);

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
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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
  if (!Array.isArray(body?.tasks) || body.tasks.some(task => !task?.job_id || !task.hashid)) {
    throw new Error("invalid task list");
  }
  return body.tasks;
}

/** 批量 claim；返回被认领的任务结果数组。 */
export async function claimTasks(base, secret, claimBody, fetchImpl = fetch) {
  const body = await requestJson(fetchImpl, base, secret, "/internal/claims", claimBody);
  if (!Array.isArray(body?.claims) || body.claims.some(claim => !claim?.job_id || !claim.fencing_token)) {
    throw new Error("invalid claims list");
  }
  return body.claims;
}

/** 提交 ack；返回解析后的 JSON 响应。 */
export async function ackResult(base, secret, ackBody, fetchImpl = fetch) {
  return requestJson(fetchImpl, base, secret, "/internal/acks", ackBody);
}

// Ego 脚本运行在独立进程中，不继承调用方 shell。只将本地配置中的目标和
// 输出目录作为 JSON 字面量写入脚本，避免每次领取一个任务却实际抓取全部榜。
function runEgo(targets, egoBin, home, execImpl) {
  mkdirSync(`${home}/consumer`, { recursive: true });
  // The browser can outlive a timed-out CLI. Remove its private destination
  // on exit so a late writer cannot publish over a newer claim.
  const dir = mkdtempSync(`${home}/consumer/.capture-`);
  const output = `${dir}/result.json`;
  try {
    const input = `const HOME = ${JSON.stringify(home)};\nconst TARGETS = ${JSON.stringify(targets)};\n`
      + `const OUT = ${JSON.stringify(output)};\n` + readFileSync(FETCH_SCRIPT_URL, "utf8");
    const { HOME, PATH, TMPDIR, USER, LANG } = process.env;
    execImpl(egoBin, ["nodejs"], {
      input,
      timeout: EGO_TIMEOUT_MS,
      stdio: ["pipe", "pipe", "inherit"],
      env: { HOME, PATH, TMPDIR, USER, LANG, HOTLENS_TARGET: targets.length === 1 ? targets[0].hashid : undefined,
        HOTLENS_HOME: home, HOTLENS_OUTPUT: output },
    });
    const result = JSON.parse(readFileSync(output, "utf8"));
    renameSync(output, `${home}/consumer/consumer-latest.json`);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** 跑单目标 Ego 抓取，返回归一前的原始榜记录。 */
export function runEgoFetch(target, egoBin, home, execImpl = execFileSync) {
  const out = runEgo([target], egoBin, home, execImpl);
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

function sanitizeError(error, env = {}) {
  let message = error instanceof Error ? error.message : String(error);
  for (const secret of [env.HOTLENS_POLL_SECRET, env.HOTLENS_INGEST_SECRET]) {
    if (secret) message = message.replaceAll(secret, "<redacted>");
  }
  return message.replace(/Bearer\s+\S+/gi, "Bearer <redacted>").replace(/[\r\n]+/g, " ").slice(0, 500);
}

function readTargets() {
  return JSON.parse(readFileSync(TARGETS_URL, "utf8"));
}

async function runOnce({ env, fetchImpl, execImpl, home, logs, onAck }) {
  const base = (env.HOTLENS_INGEST_URL ?? "https://api.hotlens.ai").replace(/\/+$/, "");
  const pollSecret = env.HOTLENS_POLL_SECRET;
  const ingestSecret = env.HOTLENS_INGEST_SECRET;

  let eligible;
  // 仅重试一次只读轮询。领取和回写遇到断线时，服务端可能已经完成写入。
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      eligible = await fetchEligible(base, pollSecret, "rebang", fetchImpl);
      break;
    } catch (error) {
      const code = error?.name === "TimeoutError" ? error.name : error?.cause?.code;
      if (attempt === 1 && RETRYABLE_POLL_ERRORS.has(code)) {
        logs.push(`[consumer] poll failed (${code}), retrying GET once`);
        continue;
      }
      const detail = PUBLIC_ERROR_CODES.has(code) ? ` (${code})` : "";
      logs.push(`[consumer] poll failed${detail}: ${sanitizeError(error, env)}`);
      return { exitCode: 1 };
    }
  }
  if (eligible.length === 0) {
    logs.push("[consumer] no eligible rebang tasks");
    return { exitCode: 0 };
  }

  const consumerId = loadOrCreateConsumerId(home);
  const targetsByHashid = new Map(readTargets().map((target) => [target.hashid, target]));
  let exitCode = 0;

  // Ego 串行执行，等上一榜回执结束后再租下一榜，避免排队耗尽 5 分钟租约。
  for (const task of eligible) {
    let claims;
    try {
      claims = await claimTasks(base, pollSecret, {
        consumer_id: consumerId,
        source: "rebang",
        job_ids: [task.job_id],
        lease_ms: LEASE_MS,
      }, fetchImpl);
    } catch (error) {
      logs.push(`[consumer] claim failed: ${sanitizeError(error, env)}`);
      return { exitCode: 1 };
    }
    const claim = claims.find(entry => entry.job_id === task.job_id);
    if (!claim) continue;
    const target = targetsByHashid.get(task.hashid);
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
    } catch (error) {
      ackBody.status = "failed";
      ackBody.last_error = sanitizeError(error, env);
    }

    // 网络失败时服务端可能已成功落盘，不能再发相反的失败回执。
    // 未完成任务由服务端在租约到期后重新开放领取。
    try {
      const receipt = await ackResult(base, ingestSecret, ackBody, fetchImpl);
      if (receipt.job_id !== claim.job_id || receipt.stored !== (ackBody.status === "succeeded")) {
        throw new Error("unexpected task receipt");
      }
    } catch (error) {
      exitCode = 1;
      logs.push(`[consumer] ack failed for ${claim.job_id}: ${sanitizeError(error, env)}`);
      continue;
    }
    onAck?.(ackBody);
    const summary = ackBody.status === "succeeded"
      ? `${ackBody.boards[0].items.length} items acked`
      : `failed ${ackBody.last_error}`;
    logs.push(`[consumer] ${task.hashid}: ${summary}`);
  }
  return { exitCode };
}

async function runDry({ env, execImpl, home, logs }) {
  const targets = readTargets();
  const fetched = runEgo(targets, env.EGO_BIN ?? EGO_BIN_DEFAULT, home, execImpl);
  const boards = Array.isArray(fetched?.boards) ? fetched.boards : [];
  const candidates = targets.map(({ hashid }) => {
    const board = boards.find(entry => entry?.hashid === hashid);
    try {
      if (!board) throw new Error("missing board");
      validateBoard(board);
      return board;
    } catch (error) {
      return { hashid, items: [], error: sanitizeError(error) };
    }
  });
  const shard = buildSourceShard({
    category: "rebang",
    shard: 0,
    runId: `dry-${Date.now()}`,
    attemptedAt: new Date().toISOString(),
    publishedAt: new Date().toISOString(),
    candidates,
    previous: null,
  });
  writeFileSync(`${home}/consumer/consumer-latest.json`, JSON.stringify(shard, null, 2));
  logs.push(`[consumer:dry] ${shard.counts.succeeded}/${shard.counts.attempted} boards normalized`);
  return { exitCode: targets.length > 0 && shard.counts.succeeded === targets.length ? 0 : 1 };
}

/**
 * 消费者主入口（可测试注入）。
 * @param argv 命令行参数；env 环境变量；fetchImpl/execImpl 测试替身；home 主目录。
 */
export async function runConsumer({ argv = [], env = process.env, fetchImpl = fetch, execImpl = execFileSync, home, onAck } = {}) {
  const logs = [];
  const homeDir = home ?? `${homedir()}/.hotlens`;
  const dry = argv.includes("--dry");
  const unknown = argv.filter((arg) => arg !== "--once" && arg !== "--dry");
  if (unknown.length > 0) {
    logs.push("[consumer] unknown argument, expected --once or --dry");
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

  const result = await runOnce({ env, fetchImpl, execImpl, home: homeDir, logs, onAck });
  return { ...result, logs };
}

// CLI 入口：仅在直接执行本文件时跑一次。
const invokedDirectly = process.argv[1] && process.argv[1].endsWith("ego-consumer.mjs");
if (invokedDirectly) {
  const result = await runConsumer({ argv: process.argv.slice(2), env: process.env });
  const output = result.exitCode === 0 ? process.stdout : process.stderr;
  for (const line of result.logs) output.write(line + "\n");
  process.exitCode = result.exitCode;
}
