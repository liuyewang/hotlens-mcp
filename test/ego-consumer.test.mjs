import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadOrCreateConsumerId,
  runConsumer,
} from "../ops/ego-consumer.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));

const okBoard = (hashid) => ({
  hashid,
  items: [{ rank: 1, title: "hot item", url: "https://example.com/item" }],
});

function egoWriteBoard(opts, boards) {
  mkdirSync(`${opts.env.HOTLENS_HOME}/consumer`, { recursive: true });
  writeFileSync(
    `${opts.env.HOTLENS_HOME}/consumer/consumer-latest.json`,
    JSON.stringify({ boards }),
  );
}

function noopFetch() {
  throw new Error("fetch should not be called");
}

function fakeExec() {
  throw new Error("execFileSync should not be called");
}

const BASE_ENV = {
  HOTLENS_POLL_SECRET: "poll-secret-value",
  HOTLENS_INGEST_URL: "https://api.hotlens.ai",
  HOTLENS_INGEST_SECRET: "ingest-secret-value",
};

test("missing cloud credentials exit 2 in normal mode", async () => {
  const { exitCode } = await runConsumer({
    argv: ["--once"],
    env: {},
    fetchImpl: noopFetch,
    execImpl: fakeExec,
  });
  assert.equal(exitCode, 2);
});

test("empty eligible list exits 0 without claiming or acking", async () => {
  const calls = { claim: 0, ack: 0 };
  const { exitCode } = await runConsumer({
    argv: ["--once"],
    env: BASE_ENV,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ tasks: [] }),
    }),
    execImpl: fakeExec,
    onClaim: () => (calls.claim += 1),
    onAck: () => (calls.ack += 1),
  });
  assert.equal(exitCode, 0);
  assert.equal(calls.claim, 0);
  assert.equal(calls.ack, 0);
});

test("only claimed tasks are executed and acked", async () => {
  const executed = [];
  const acks = [];
  const authByPath = {};
  const { exitCode } = await runConsumer({
    argv: ["--once"],
    env: BASE_ENV,
    fetchImpl: async (url, options) => {
      const path = String(url).split("/internal/")[1] ?? "";
      authByPath[path] = options.headers?.authorization;
      if (String(url).endsWith("/internal/claims")) {
        return { ok: true, json: async () => ({ claims: [{ job_id: "j1", fencing_token: "c1:1" }] }) };
      }
      return { ok: true, json: async () => ({ tasks: [{ job_id: "j1", hashid: "L4MdA5ldxD" }, { job_id: "j2", hashid: "ARe1QZ2e7n" }] }) };
    },
    execImpl: (bin, args, opts) => {
      executed.push(opts.env?.HOTLENS_TARGET);
      egoWriteBoard(opts, [okBoard("L4MdA5ldxD")]);
    },
    onAck: (body) => acks.push(body),
  });
  assert.equal(exitCode, 0);
  assert.deepEqual(executed, ["L4MdA5ldxD"]);
  assert.equal(acks.length, 1);
  assert.equal(acks[0].job_id, "j1");
  const ackedBoard = acks[0].boards[0];
  assert.ok(ackedBoard.source_fetched_at && Number.isFinite(Date.parse(ackedBoard.source_fetched_at)));
  assert.ok(ackedBoard.last_success_at && Number.isFinite(Date.parse(ackedBoard.last_success_at)));
  assert.equal(ackedBoard.items[0].url, "https://example.com/item");
  // Poll-side uses POLL secret; ack-side uses INGEST secret.
  assert.equal(authByPath["claims"], "Bearer poll-secret-value");
  assert.equal(authByPath["acks"], "Bearer ingest-secret-value");
});

test("ego failure acks failed with last_error while other tasks continue", async () => {
  const acks = [];
  let taskIndex = 0;
  const { exitCode } = await runConsumer({
    argv: ["--once"],
    env: BASE_ENV,
    fetchImpl: async (url) => {
      if (String(url).endsWith("/internal/claims")) {
        return { ok: true, json: async () => ({ claims: [{ job_id: "j1", fencing_token: "c1:1" }, { job_id: "j2", fencing_token: "c1:1" }] }) };
      }
      return { ok: true, json: async () => ({ tasks: [{ job_id: "j1", hashid: "L4MdA5ldxD" }, { job_id: "j2", hashid: "ARe1QZ2e7n" }] }) };
    },
    execImpl: (bin, args, opts) => {
      taskIndex += 1;
      if (taskIndex === 1) throw new Error("connect ECONNREFUSED");
      egoWriteBoard(opts, [okBoard("ARe1QZ2e7n")]);
    },
    onAck: (body) => acks.push(body),
  });
  assert.equal(exitCode, 0);
  const failed = acks.find((a) => a.status === "failed");
  const succeeded = acks.find((a) => a.status === "succeeded");
  assert.ok(failed);
  assert.match(failed.last_error, /ECONNREFUSED/);
  assert.ok(succeeded);
});

test("offline poll rejects: no ack, non-zero exit, no retry storm", async () => {
  let pollCount = 0;
  const { exitCode } = await runConsumer({
    argv: ["--once"],
    env: BASE_ENV,
    fetchImpl: async () => {
      pollCount += 1;
      throw new Error("network down");
    },
    execImpl: fakeExec,
  });
  assert.notEqual(exitCode, 0);
  assert.equal(pollCount, 1);
});

test("consumer id is persisted; logs never carry the poll secret", async () => {
  const home = join(here, "consumer-home");
  rmSync(home, { recursive: true, force: true });
  const { logs, exitCode } = await runConsumer({
    argv: ["--once"],
    env: BASE_ENV,
    fetchImpl: async () => ({ ok: true, json: async () => ({ tasks: [] }) }),
    execImpl: fakeExec,
    home,
  });
  assert.equal(exitCode, 0);
  const id = loadOrCreateConsumerId(home);
  assert.equal(typeof id, "string");
  assert.ok(id.length > 0);
  for (const line of logs) {
    assert.ok(!line.includes("poll-secret-value"));
    assert.ok(!line.includes("ingest-secret-value"));
  }
});

test("dry mode traverses targets locally without API poll, claim, ack, or R2 write", async () => {
  const acks = [];
  const home = join(here, "consumer-dry-home");
  rmSync(home, { recursive: true, force: true });
  const { exitCode, logs } = await runConsumer({
    argv: ["--once", "--dry"],
    env: {},
    fetchImpl: noopFetch,
    execImpl: (bin, args, opts) => {
      egoWriteBoard(opts, ["L4MdA5ldxD", "ARe1QZ2e7n", "WxPub00001"].map(okBoard));
    },
    home,
    onAck: (body) => acks.push(body),
  });
  assert.equal(exitCode, 0);
  assert.equal(acks.length, 0);
  const latest = readFileSync(
    join(home, "consumer", "consumer-latest.json"),
    "utf8",
  );
  const parsed = JSON.parse(latest);
  assert.equal(parsed.schema_version, "2.0");
  assert.equal(parsed.category, "rebang");
  assert.ok(parsed.boards.length > 0);
  for (const board of parsed.boards) {
    assert.ok(typeof board.hashid === "string");
    for (const item of board.items ?? []) {
      assert.ok(typeof item.title === "string");
      assert.ok(/^https?:\/\//.test(item.url));
    }
  }
  for (const line of logs) assert.ok(!line.includes("poll-secret-value"));
});

test("consumer-fetch.js wraps its body in try/catch and finishes the task space", () => {
  const source = readFileSync(
    new URL("../ops/ego/consumer-fetch.js", import.meta.url),
    "utf8",
  );
  assert.match(source, /task\.finish\(\s*\{\s*keep:\s*\[\]\s*\}\s*\)/);
  assert.match(source, /try\s*\{/);
  assert.match(source, /catch/);
});
