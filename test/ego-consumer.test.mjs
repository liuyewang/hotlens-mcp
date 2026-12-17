import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, writeFileSync, mkdirSync, rmSync, mkdtempSync, copyFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadOrCreateConsumerId,
  runConsumer,
  runEgoFetch,
} from "../ops/ego-consumer.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));

function temporaryHome(t) {
  const dir = mkdtempSync(join(tmpdir(), "hotlens-consumer-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, ".hotlens");
}

const okBoard = (hashid) => ({
  hashid,
  items: [{ rank: 1, title: "hot item", url: "https://example.com/item" }],
});

function egoWriteBoard(opts, boards) {
  mkdirSync(`${opts.env.HOTLENS_HOME}/consumer`, { recursive: true });
  writeFileSync(
    opts.env.HOTLENS_OUTPUT,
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

test("CLI writes a missing-credentials diagnostic without leaking configured values", (t) => {
  const { status, stderr } = spawnSync(process.execPath, [join(here, "../ops/ego-consumer.mjs"), "--once"], {
    encoding: "utf8",
    env: { HOME: temporaryHome(t), HOTLENS_POLL_SECRET: "poll-secret-value" },
  });
  assert.equal(status, 2);
  assert.match(stderr, /missing credentials: .*HOTLENS_INGEST_SECRET/);
  assert.doesNotMatch(stderr, /poll-secret-value/);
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

test("malformed task or claim responses are not reported as an empty queue", async (t) => {
  for (const poll of [{}, { tasks: [{ job_id: "j1", hashid: "L4MdA5ldxD" }] }]) {
    const { exitCode } = await runConsumer({
      home: temporaryHome(t),
      env: BASE_ENV,
      fetchImpl: async url => ({ ok: true, json: async () => url.endsWith("/claims") ? {} : poll }),
      execImpl: fakeExec,
    });
    assert.equal(exitCode, 1);
  }
});

test("Ego with no inherited shell settings visits only the requested board", (t) => {
  const home = temporaryHome(t);
  for (const path of ["ego/rebang-targets.json", "lib/xhs-item.mjs", "lib/ego-page.mjs"]) {
    mkdirSync(join(home, path, ".."), { recursive: true });
    copyFileSync(join(here, "../ops", path), join(home, path));
  }
  const target = JSON.parse(readFileSync(join(home, "ego/rebang-targets.json"), "utf8"))[1];
  const board = runEgoFetch(target, "unused", home, (_bin, _args, opts) => {
    // Run the exact ESM script with a local page stand-in. No browser or network.
    const stub = `
      const taskSpace = async () => ({
        page: () => ({
          url: async () => "about:blank",
          goto: async url => console.log("visit " + url),
          waitForSelector: async () => {}, waitForFunction: async () => {},
          evaluate: async () => Array(5).fill({title: 'item', url: 'https://example.org/', text: ''}),
        }),
        finish: async () => console.log("finished"),
      });
    `;
    const output = execFileSync(process.execPath, ["--input-type=module", "-"], {
      encoding: "utf8",
      env: { HOME: join(home, "..") },
      input: stub + opts.input,
    });
    assert.deepEqual(output.split("\n").filter(line => line.startsWith("visit ") || line === "finished"), [
      "visit " + target.url, "finished",
    ]);
  });
  assert.equal(board.items.length, 5);
});

test("only claimed tasks are executed and acked", async (t) => {
  const executed = [];
  const acks = [];
  const authByPath = {};
  const { exitCode } = await runConsumer({
    home: temporaryHome(t),
    argv: ["--once"],
    env: BASE_ENV,
    fetchImpl: async (url, options) => {
      const path = String(url).split("/internal/")[1] ?? "";
      authByPath[path] = options.headers?.authorization;
      if (String(url).endsWith("/internal/claims")) {
        return { ok: true, json: async () => ({ claims: [{ job_id: "j1", fencing_token: "c1:1" }] }) };
      }
      if (path === "acks") return { ok: true, json: async () => ({ stored: true, job_id: "j1" }) };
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

test("three slow boards each receive a fresh lease just before their own fetch", async (t) => {
  const tasks = ["L4MdA5ldxD", "ARe1QZ2e7n", "WxPub00001"].map((hashid) => ({ job_id: "slot:" + hashid, hashid }));
  let now = 0;
  const deadlines = new Map();
  const published = [];
  const result = await runConsumer({
    home: temporaryHome(t),
    env: BASE_ENV,
    fetchImpl: async (url, options) => {
      if (url.endsWith("/internal/claims")) {
        const { job_ids, lease_ms } = JSON.parse(options.body);
        const claims = job_ids.map((job_id) => {
          deadlines.set(job_id, now + lease_ms);
          return { job_id, fencing_token: "consumer:1" };
        });
        return { ok: true, json: async () => ({ claims }) };
      }
      if (url.endsWith("/internal/acks")) {
        const { job_id, status } = JSON.parse(options.body);
        if (deadlines.get(job_id) <= now) return { ok: false, status: 409 };
        if (status === "succeeded") published.push(job_id);
        return { ok: true, json: async () => ({ stored: true, job_id }) };
      }
      return { ok: true, json: async () => ({ tasks }) };
    },
    execImpl: (_bin, _args, opts) => {
      now += 200_000; // each fetch stays within the 240s timeout
      egoWriteBoard(opts, [okBoard(opts.env.HOTLENS_TARGET)]);
    },
  });
  assert.deepEqual(published, tasks.map(task => task.job_id));
  assert.equal(result.exitCode, 0);
});

test("ego failure acks failed with last_error while other tasks continue", async (t) => {
  const acks = [];
  let taskIndex = 0;
  const { exitCode } = await runConsumer({
    home: temporaryHome(t),
    argv: ["--once"],
    env: BASE_ENV,
    fetchImpl: async (url, options) => {
      if (String(url).endsWith("/internal/claims")) {
        const claims = JSON.parse(options.body).job_ids.map(job_id => ({ job_id, fencing_token: "c1:1" }));
        return { ok: true, json: async () => ({ claims }) };
      }
      if (url.endsWith("/internal/acks")) {
        const { job_id, status } = JSON.parse(options.body);
        return { ok: true, json: async () => ({ job_id, status, stored: status === "succeeded" }) };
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

for (const [label, receipt] of [
  ["temporarily unavailable", { ok: false, status: 503 }],
  ["wrong task", { ok: true, json: async () => ({ stored: true, job_id: "another" }) }],
]) {
  test(`uncertain ack (${label}) never converts a successful fetch to a failed ack`, async (t) => {
    const attempts = [];
    const confirmed = [];
    const { exitCode, logs } = await runConsumer({
      home: temporaryHome(t),
      env: BASE_ENV,
      fetchImpl: async (url, options) => {
        if (url.endsWith("/internal/claims")) {
          return { ok: true, json: async () => ({ claims: [{ job_id: "j1", fencing_token: "c1:1" }] }) };
        }
        if (url.endsWith("/internal/acks")) {
          attempts.push(JSON.parse(options.body).status);
          return receipt;
        }
        return { ok: true, json: async () => ({ tasks: [{ job_id: "j1", hashid: "L4MdA5ldxD" }] }) };
      },
      execImpl: (_bin, _args, opts) => egoWriteBoard(opts, [okBoard("L4MdA5ldxD")]),
      onAck: (ack) => confirmed.push(ack),
    });
    assert.deepEqual(attempts, ["succeeded"]);
    assert.deepEqual(confirmed, []);
    assert.equal(exitCode, 1);
    assert.match(logs.join("\n"), /ack failed/);
  });
}

test("a socket closed mid-poll gets one new GET and the first error remains visible", async () => {
  const methods = [];
  const { exitCode, logs } = await runConsumer({
    env: BASE_ENV,
    fetchImpl: async (_url, options) => {
      methods.push(options.method);
      if (methods.length === 1) {
        throw new TypeError("fetch failed", { cause: { code: "UND_ERR_SOCKET", message: "private detail" } });
      }
      return Response.json({ tasks: [] });
    },
    execImpl: fakeExec,
  });
  assert.equal(exitCode, 0);
  assert.deepEqual(methods, ["GET", "GET"]);
  assert.match(logs.join("\n"), /UND_ERR_SOCKET/);
  assert.match(logs.join("\n"), /no eligible/);
  assert.doesNotMatch(logs.join("\n"), /private detail/);
});

test("poll logs only known transport codes; offline, TLS and HTTP errors are not retried", async () => {
  for (const [code, expected] of [
    ["UND_ERR_CONNECT_TIMEOUT", 2], ["ENETUNREACH", 1], ["EAI_AGAIN", 1],
    ["CERT_HAS_EXPIRED", 1], ["PRIVATE_CODE", 1], ["503", 1],
  ]) {
    let attempts = 0;
    const { exitCode, logs } = await runConsumer({
      env: BASE_ENV,
      fetchImpl: async () => {
        attempts++;
        if (code === "503") return { ok: false, status: 503 };
        throw new TypeError("fetch failed", { cause: { code, message: "private detail" } });
      },
      execImpl: fakeExec,
    });
    assert.equal(attempts, expected, code);
    assert.equal(exitCode, 1);
    assert.doesNotMatch(logs.join("\n"), /private detail|PRIVATE_CODE|no eligible/);
    if (code !== "PRIVATE_CODE") assert.ok(logs.at(-1).includes(code), code);
  }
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

test("diagnostics remove credentials even outside an authorization header", async () => {
  const { logs } = await runConsumer({
    env: BASE_ENV,
    fetchImpl: async () => {
      throw new Error("rejected poll-secret-value, ingest-secret-value\nbearer leaked-token");
    },
    execImpl: fakeExec,
  });
  assert.doesNotMatch(logs.join(""), /secret-value|leaked-token|\n/);
});

test("consumer id is persisted; logs never carry the poll secret", async (t) => {
  const home = temporaryHome(t);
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

test("dry mode traverses targets locally without API poll, claim, ack, or R2 write", async (t) => {
  const acks = [];
  const home = temporaryHome(t);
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

test("a partial dry-run cannot pass by omitting failed targets", async (t) => {
  const { exitCode, logs } = await runConsumer({
    argv: ["--dry"],
    home: temporaryHome(t),
    env: {},
    fetchImpl: noopFetch,
    execImpl: (_bin, _args, opts) => egoWriteBoard(opts, [okBoard("L4MdA5ldxD")]),
  });
  assert.equal(exitCode, 1);
  assert.match(logs.join("\n"), /1\/3 boards/);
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

test("a blocked internal new tab on Ego Lite does not prevent the claimed board from loading", t => {
  const home = temporaryHome(t);
  for (const path of ["ego/rebang-targets.json", "lib/xhs-item.mjs", "lib/ego-page.mjs"]) {
    mkdirSync(join(home, path, ".."), { recursive: true });
    copyFileSync(join(here, "../ops", path), join(home, path));
  }
  const target = JSON.parse(readFileSync(join(home, "ego/rebang-targets.json"), "utf8"))[1];
  const board = runEgoFetch(target, "unused", home, (_bin, _args, opts) => {
    const output = execFileSync(process.execPath, ["--input-type=module", "-"], {
      encoding: "utf8",
      input: `
        const blocked = async () => { throw new Error("Not allowed"); };
        const taskSpace = async () => ({
          page: () => ({ url: blocked, goto: blocked }),
          tabs: async () => [{label: "p1", openedBy: "agent", url: "chrome://newtab/"}],
          newPage: async () => ({
            goto: async url => console.log("visit " + url),
            waitForSelector: async () => {}, waitForFunction: async () => {},
            evaluate: async () => Array(5).fill({title: 'item', url: 'https://example.org/', text: ''}),
          }),
          finish: async () => console.log("finished"),
        });
      ` + opts.input,
    });
    assert.deepEqual(output.split("\n").filter(line => line.startsWith("visit ") || line === "finished"), [
      "visit " + target.url, "finished",
    ]);
  });
  assert.equal(board.items.length, 5);
});

test("an existing tab, a user tab or a different browser error must not trigger a substitute", async () => {
  const { initialPage } = await import("../ops/lib/ego-page.mjs");
  for (const [title, openedBy, message] of [
    ["New Tab", "unknown", "Not allowed"], ["Board", "agent", "Not allowed"], ["新标签页", "agent", "Disconnected"],
  ]) {
    const error = new Error(message);
    await assert.rejects(initialPage({
      page: () => ({ url: async () => { throw error; } }),
      tabs: async () => [{ label: "p1", title, openedBy, url: title === "Board" ? "https://example.org/" : "chrome://newtab/" }],
      newPage: () => assert.fail("unexpected new tab"),
    }), error);
  }
});

test("both collectors wait for filled cards, accepting a genuinely short board after a bounded grace period", async t => {
  const { waitForBoard } = await import("../ops/lib/ego-page.mjs");
  t.after(() => { delete globalThis.document; });
  let count = 10;
  globalThis.document = {
    querySelectorAll: selector => selector === "article"
      ? Array.from({ length: count }, () => ({ querySelector: () => ({}) })) : [],
  };
  await waitForBoard({
    waitForFunction: async (ready, args) => {
      assert.equal(ready(args), false);
      count = 20;
      assert.equal(ready(args), true);
      count = 10;
      assert.equal(ready({ ...args, deadline: 0 }), true);
      count = 4;
      assert.equal(ready({ ...args, deadline: 0 }), false);
    },
  }, { kind: "price", minItems: 5 });
});

test("a timed-out Ego process cannot overwrite a later capture of the same board", t => {
  const home = temporaryHome(t);
  const target = { hashid: "L4MdA5ldxD" };
  let lateWrite;
  const output = opts => opts.env.HOTLENS_OUTPUT;
  assert.throws(() => runEgoFetch(target, "unused", home, (_, args, opts) => {
    lateWrite = () => writeFileSync(output(opts), JSON.stringify({ boards: [okBoard(target.hashid)] }));
    throw Object.assign(new Error("timeout"), { code: "ETIMEDOUT" });
  }), { code: "ETIMEDOUT" });
  const current = { ...okBoard(target.hashid), heat: "new capture" };
  const board = runEgoFetch(target, "unused", home, (_, args, opts) => {
    writeFileSync(output(opts), JSON.stringify({ boards: [current] }));
    assert.throws(lateWrite, { code: "ENOENT" });
  });
  assert.deepEqual(board, current);
  assert.deepEqual(JSON.parse(readFileSync(join(home, "consumer/consumer-latest.json"), "utf8")).boards, [current]);
});
