import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  handleInternalAcks,
  handleInternalClaims,
  handleInternalTasksGet,
  isAuthorized,
  validateAckPayload,
} from "../worker/src/internal-api.ts";
import { HotlensTaskDO } from "../worker/src/tasks-do.ts";
import { isBoardConfiguredEligible } from "../worker/src/coverage-eligibility.ts";

/** In-memory DO storage stub aligned to the tasks-do surface. */
function memoryState() {
  const map = new Map<string, unknown>();
  return {
    storage: {
      async get<T = unknown>(key: string): Promise<T | undefined> {
        return map.has(key) ? (structuredClone(map.get(key)) as T) : undefined;
      },
      async put(key: string, value: unknown): Promise<void> {
        map.set(key, structuredClone(value));
      },
      async delete(key: string): Promise<boolean> {
        return map.delete(key);
      },
      async list<T = unknown>(): Promise<Map<string, T>> {
        return new Map(structuredClone([...map.entries()]));
      },
      setAlarm() {
        /* no-op in tests */
      },
    },
  };
}

const WATCHLIST = JSON.parse(
  readFileSync(new URL("../ops/watchlist.json", import.meta.url), "utf8"),
) as { boards: Array<{ hashid: string }> };
const REBANG_TARGETS = JSON.parse(
  readFileSync(new URL("../ops/ego/rebang-targets.json", import.meta.url), "utf8"),
) as Array<{ hashid: string; url: string }>;

// --- fakes -------------------------------------------------------------------

function memoryR2() {
  const fixtures: Record<string, unknown> = {};
  const writes: Array<{ key: string; value: unknown }> = [];
  const etags = new Map<string, string>();
  return {
    fixtures,
    writes,
    async get(key: string) {
      const data = structuredClone(fixtures[key]);
      return data ? { etag: etags.get(key), json: async () => data } : null;
    },
    async put(key: string, value: string, options?: {
      onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string };
    }) {
      const condition = options?.onlyIf;
      if (condition?.etagDoesNotMatch === "*" && etags.has(key)) return null;
      if (condition?.etagMatches && condition.etagMatches !== etags.get(key)) return null;
      fixtures[key] = JSON.parse(value);
      writes.push({ key, value: fixtures[key] });
      const etag = String(writes.length);
      etags.set(key, etag);
      return { etag };
    },
    async delete(key: string) {
      etags.delete(key);
      delete fixtures[key];
    },
    async list() {
      return { objects: [], truncated: false };
    },
  };
}

function memoryDO() {
  return new HotlensTaskDO(memoryState(), {});
}

async function claimedTask(body = validAckBody, leaseMs = 300_000, now = Date.now()) {
  const taskDO = memoryDO();
  const { job_id, source, consumer_id, boards } = body;
  await taskDO.createTask({ job_id, source, hashid: boards[0].hashid, failure_class: null, run_slot: "s1" });
  await taskDO.claim({ consumer_id, source, job_ids: [job_id], lease_ms: leaseMs, now });
  return taskDO;
}

function ackRequest(body: unknown = validAckBody) {
  return requestWith("POST", "/internal/acks", { authorization: "Bearer ingest-secret", body });
}

function makeEnv(pollSecret: string | null | undefined = "poll-secret", ingestSecret: string | null | undefined = "ingest-secret") {
  const r2 = memoryR2();
  return {
    r2,
    env: {
      SNAPSHOTS: r2,
      HOTLENS_POLL_SECRET: pollSecret ?? undefined,
      HOTLENS_INGEST_SECRET: ingestSecret ?? undefined,
    },
  };
}

function requestWith(
  method: string,
  path: string,
  options: { authorization?: string; body?: unknown; contentLength?: number } = {},
): Request {
  const headers: Record<string, string> = {};
  if (options.authorization) headers.authorization = options.authorization;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.contentLength !== undefined) headers["content-length"] = String(options.contentLength);
  return new Request(`https://api.hotlens.ai${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

const validAckBody = {
  consumer_id: "c1",
  fencing_token: "c1:1",
  job_id: "s1:watch:KqndgxeLl9",
  status: "succeeded",
  schema_version: "2.0",
  source: "watch",
  category: "watch",
  run_id: "watch-1",
  boards: [
    {
      hashid: "KqndgxeLl9",
      items: [{ rank: 1, title: "已知条目", url: "https://example.com/a" }],
    },
  ],
};

test("missing or mismatched secret returns 401; unconfigured secret returns 503", async () => {
  const { env } = makeEnv();
  const noHeader = await handleInternalAcks(requestWith("POST", "/internal/acks", { body: validAckBody }), env, memoryDO());
  assert.equal(noHeader.status, 401);
  const wrong = await handleInternalAcks(
    requestWith("POST", "/internal/acks", { authorization: "Bearer wrong", body: validAckBody }),
    env,
    memoryDO(),
  );
  assert.equal(wrong.status, 401);
  const { env: noSecret } = makeEnv("poll-secret", null);
  const unconfigured = await handleInternalAcks(
    requestWith("POST", "/internal/acks", { authorization: "Bearer x", body: validAckBody }),
    noSecret,
    memoryDO(),
  );
  assert.equal(unconfigured.status, 503);
});

test("split secrets: poll endpoints reject ingest secret, ack rejects poll secret", async () => {
  const { env } = makeEnv();
  // Poll-side: GET tasks and POST claims must not accept the ingest secret.
  const tasksCross = await handleInternalTasksGet(
    requestWith("GET", "/internal/tasks", { authorization: "Bearer ingest-secret" }),
    env,
    memoryDO(),
  );
  assert.equal(tasksCross.status, 401);
  const claimsCross = await handleInternalClaims(
    requestWith("POST", "/internal/claims", { authorization: "Bearer ingest-secret", body: {} }),
    env,
    memoryDO(),
  );
  assert.equal(claimsCross.status, 401);
  // Ack-side must not accept the poll secret.
  const ackCross = await handleInternalAcks(
    requestWith("POST", "/internal/acks", { authorization: "Bearer poll-secret", body: validAckBody }),
    env,
    memoryDO(),
  );
  assert.equal(ackCross.status, 401);
  // Unconfigured per-role secret → 503.
  const { env: noPoll } = makeEnv(null, "ingest-secret");
  const tasksNoPoll = await handleInternalTasksGet(
    requestWith("GET", "/internal/tasks", { authorization: "Bearer x" }),
    noPoll,
    memoryDO(),
  );
  assert.equal(tasksNoPoll.status, 503);
});

test("invalid envelope, ownership mismatch, and bad items return 422", async () => {
  const { env } = makeEnv("poll-secret");
  const badEnvelope = await handleInternalAcks(
    requestWith("POST", "/internal/acks", {
      authorization: "Bearer ingest-secret",
      body: { ...validAckBody, schema_version: "1.0" },
    }),
    env,
    memoryDO(),
  );
  assert.equal(badEnvelope.status, 422);

  const wrongCategory = await handleInternalAcks(
    requestWith("POST", "/internal/acks", {
      authorization: "Bearer ingest-secret",
      body: { ...validAckBody, category: "rebang" },
    }),
    env,
    memoryDO(),
  );
  assert.equal(wrongCategory.status, 422);

  // KqndgxeLl9 is registered tophub; a rebang-source ack must be rejected on ownership.
  const ownership = await handleInternalAcks(
    requestWith("POST", "/internal/acks", {
      authorization: "Bearer ingest-secret",
      body: { ...validAckBody, source: "rebang" },
    }),
    env,
    memoryDO(),
  );
  assert.equal(ownership.status, 422);

  const badItem = await handleInternalAcks(
    requestWith("POST", "/internal/acks", {
      authorization: "Bearer ingest-secret",
      body: {
        ...validAckBody,
        boards: [{ hashid: "KqndgxeLl9", items: [{ rank: 1, title: "", url: "ftp://bad" }] }],
      },
    }),
    env,
    memoryDO(),
  );
  assert.equal(badItem.status, 422);
});

test("body over 5MB returns 413", async () => {
  const { env } = makeEnv("poll-secret");
  const res = await handleInternalAcks(
    requestWith("POST", "/internal/acks", {
      authorization: "Bearer ingest-secret",
      body: validAckBody,
      contentLength: 6 * 1024 * 1024,
    }),
    env,
    memoryDO(),
  );
  assert.equal(res.status, 413);
});

test("successful ack writes immutable snapshot then current, and returns no secret", async () => {
  const { env, r2 } = makeEnv("poll-secret");
  const taskDO = await claimedTask();
  const res = await handleInternalAcks(
    requestWith("POST", "/internal/acks", { authorization: "Bearer ingest-secret", body: validAckBody }),
    env,
    taskDO,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.stored, true);
  assert.equal(body.job_id, "s1:watch:KqndgxeLl9");
  assert.ok(body.result_ref);
  assert.ok(r2.fixtures["v2/snapshots/watch/watch-1.json"]);
  assert.ok(r2.fixtures["v2/sources/watch/current.json"]);
  // Response body and headers must not echo the secret.
  assert.doesNotMatch(JSON.stringify(body), /poll-secret/);
  assert.equal(res.headers.get("authorization"), null);
});

test("fencing mismatch returns 409; unknown job returns 404", async () => {
  const { env } = makeEnv("poll-secret");
  const taskDO = await claimedTask();
  const fencing = await handleInternalAcks(
    requestWith("POST", "/internal/acks", {
      authorization: "Bearer ingest-secret",
      body: { ...validAckBody, fencing_token: "c9:9" },
    }),
    env,
    taskDO,
  );
  assert.equal(fencing.status, 409);

  const unknown = await handleInternalAcks(
    requestWith("POST", "/internal/acks", {
      authorization: "Bearer ingest-secret",
      body: { ...validAckBody, job_id: "missing:job" },
    }),
    env,
    memoryDO(),
  );
  assert.equal(unknown.status, 404);
});

test("tasks list and single task lookup are authenticated and mapped", async () => {
  const { env } = makeEnv("poll-secret");
  const list = await handleInternalTasksGet(
    requestWith("GET", "/internal/tasks?source=watch&limit=10", { authorization: "Bearer poll-secret" }),
    env,
    memoryDO(),
  );
  assert.equal(list.status, 200);
  const missing = await handleInternalTasksGet(
    requestWith("GET", "/internal/tasks/s1:watch:nope", { authorization: "Bearer poll-secret" }),
    env,
    memoryDO(),
  );
  assert.equal(missing.status, 404);
});

test("validateAckPayload rejects malformed envelopes", () => {
  assert.throws(() => validateAckPayload(null), /envelope/);
  assert.throws(() => validateAckPayload({ ...validAckBody, run_id: "bad id!" }), /run_id/);
  assert.throws(() => validateAckPayload({
    ...validAckBody, source_fetched_at: "2026-01-01T00:00:00Z", attempted_at: "not-a-time",
  }), /attempted_at/);
});

// --- Task 3 fix round 1: Important 1 (failed ack suppresses all R2 writes) ----

test("failed ack writes no snapshot or current, even with a real DO", async () => {
  const r2 = memoryR2();
  const env = { HOTLENS_POLL_SECRET: "poll-secret", HOTLENS_INGEST_SECRET: "ingest-secret", SNAPSHOTS: r2 };
  const taskDO = new HotlensTaskDO(memoryState(), { TASK_MAX_ATTEMPTS: 1 });
  const jobId = "s1:watch:KqndgxeLl9";
  await taskDO.createTask({
    job_id: jobId,
    source: "watch",
    hashid: "KqndgxeLl9",
    failure_class: "network",
    run_slot: "2026-12-09:08",
  });
  const claims = await taskDO.claim({
    consumer_id: "c1",
    source: "watch",
    job_ids: [jobId],
    lease_ms: 300_000,
    now: Date.now(),
  });
  assert.equal(claims.length, 1);

  // Seed an existing last-good current; nothing in this ack may touch R2.
  await env.SNAPSHOTS.put(
    "v2/sources/watch/current.json",
    JSON.stringify({ preserved: true }),
  );
  const before = structuredClone(r2.fixtures);

  const res = await handleInternalAcks(
    requestWith("POST", "/internal/acks", {
      authorization: "Bearer ingest-secret",
      body: {
        ...validAckBody,
        job_id: jobId,
        consumer_id: "c1",
        fencing_token: claims[0].fencing_token,
        status: "failed",
        last_error: "collector unreachable",
      },
    }),
    env,
    taskDO,
  );

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.stored, false);
  // R2 fixtures identical before/after: no snapshot, current last-good preserved.
  assert.deepEqual(r2.fixtures, before);
  const record = await taskDO.getTask(jobId);
  assert.equal(record?.status, "failed");
  assert.equal(record?.last_error, "collector unreachable");
  assert.equal(record?.result_ref, null);
});

// --- Task 3 fix round 1: Important 2 (configurable executable set) ----------

test("eligibility matches the configured watchlist and rebang targets (31+3)", () => {
  assert.equal(WATCHLIST.boards.length, 31);
  assert.equal(REBANG_TARGETS.length, 3);
  for (const board of WATCHLIST.boards) {
    assert.equal(isBoardConfiguredEligible("watch", board.hashid), true);
  }
  for (const target of REBANG_TARGETS) {
    assert.equal(isBoardConfiguredEligible("rebang", target.hashid), true);
    assert.ok(/^https?:\/\//.test(target.url));
  }
  // Dual-absent / unknown / source mismatch are not eligible.
  assert.equal(isBoardConfiguredEligible("watch", "definitely-missing"), false);
  assert.equal(isBoardConfiguredEligible("rebang", "KqndgxeLl9"), false);
  assert.equal(isBoardConfiguredEligible("watch", "L4MdA5ldxD"), false);
});

test("ack rejects an unknown board before any R2 write", async () => {
  const r2 = memoryR2();
  const env = { HOTLENS_POLL_SECRET: "poll-secret", HOTLENS_INGEST_SECRET: "ingest-secret", SNAPSHOTS: r2 };
  const taskDO = new HotlensTaskDO(memoryState(), {});
  const res = await handleInternalAcks(
    requestWith("POST", "/internal/acks", {
      authorization: "Bearer ingest-secret",
      body: {
        ...validAckBody,
        boards: [{ hashid: "missing-board", items: [] }],
      },
    }),
    env,
    taskDO,
  );
  // Unknown / not-configured boards are 422 and never reach R2.
  assert.equal(res.status, 422);
  assert.deepEqual(r2.fixtures, {});
});

test("success ack merges into existing current without wiping other last-good boards", async () => {
  const { env } = makeEnv("poll-secret");
  const taskDO = await claimedTask();
  await env.SNAPSHOTS!.put(
    "v2/sources/watch/current.json",
    JSON.stringify({
      schema_version: "2.0",
      category: "watch",
      boards: [
        {
          hashid: "KqndgxeLl9",
          items: [{ rank: 1, title: "old-a", url: "https://old.a" }],
          source_fetched_at: "2026-12-01T00:00:00.000Z",
        },
        {
          hashid: "Jb0vmloB1G",
          items: [{ rank: 1, title: "old-b", url: "https://old.b" }],
          source_fetched_at: "2026-12-01T00:00:00.000Z",
        },
      ],
    }),
  );

  const res = await handleInternalAcks(
    requestWith("POST", "/internal/acks", {
      authorization: "Bearer ingest-secret",
      body: {
        ...validAckBody,
        boards: [{ hashid: "KqndgxeLl9", items: [{ rank: 1, title: "new-a", url: "https://new.a" }] }],
      },
    }),
    env,
    taskDO,
  );
  assert.equal(res.status, 200);

  const current = await (await env.SNAPSHOTS!.get("v2/sources/watch/current.json"))!
    .json() as { boards: Array<Record<string, unknown>> };
  assert.equal(current.boards.length, 2);
  const other = current.boards.find((b) => b.hashid === "Jb0vmloB1G")!;
  assert.deepEqual(other.items, [{ rank: 1, title: "old-b", url: "https://old.b" }]);
  assert.equal(other.source_fetched_at, "2026-12-01T00:00:00.000Z");
  const target = current.boards.find((b) => b.hashid === "KqndgxeLl9")!;
  assert.ok(target.source_fetched_at && Number.isFinite(Date.parse(String(target.source_fetched_at))));
  assert.ok(target.last_success_at && Number.isFinite(Date.parse(String(target.last_success_at))));
  const snapshot = await (await env.SNAPSHOTS!.get("v2/snapshots/watch/watch-1.json"))!
    .json() as { boards: Array<Record<string, unknown>> };
  const snapTarget = snapshot.boards.find((b) => b.hashid === "KqndgxeLl9")!;
  assert.equal(snapTarget.source_fetched_at, target.source_fetched_at);
  assert.equal(snapTarget.last_success_at, target.last_success_at);
});

test("board with invalid source time returns 422 and writes no R2", async () => {
  const { env } = makeEnv("poll-secret");
  const res = await handleInternalAcks(
    requestWith("POST", "/internal/acks", {
      authorization: "Bearer ingest-secret",
      body: {
        ...validAckBody,
        boards: [{ hashid: "KqndgxeLl9", items: [{ rank: 1, title: "x", url: "https://x" }], source_fetched_at: "not-a-date" }],
      },
    }),
    env,
    memoryDO(),
  );
  assert.equal(res.status, 422);
  assert.deepEqual(env.SNAPSHOTS!.fixtures, {});
});

test("legacy ack without board times backfills parseable timestamps", async () => {
  const { env } = makeEnv("poll-secret");
  const taskDO = await claimedTask();
  const res = await handleInternalAcks(
    requestWith("POST", "/internal/acks", {
      authorization: "Bearer ingest-secret",
      body: validAckBody,
    }),
    env,
    taskDO,
  );
  assert.equal(res.status, 200);
  const current = await (await env.SNAPSHOTS!.get("v2/sources/watch/current.json"))!
    .json() as { boards: Array<Record<string, unknown>> };
  const board = current.boards.find((b) => b.hashid === "KqndgxeLl9")!;
  assert.ok(board.source_fetched_at && Number.isFinite(Date.parse(String(board.source_fetched_at))));
  assert.ok(board.last_success_at && Number.isFinite(Date.parse(String(board.last_success_at))));
  assert.ok(board.last_attempt_at && Number.isFinite(Date.parse(String(board.last_attempt_at))));
});

const watchCurrent = "v2/sources/watch/current.json";

for (const operation of ["get", "put"] as const) {
  test(`current ${operation} failure leaves the task retryable and the next ack publishes it`, async () => {
    const { env, r2 } = makeEnv();
    const taskDO = await claimedTask();
    const outage = {
      ...env,
      SNAPSHOTS: {
        ...r2,
        [operation]: (key: string, value: string, options?: Parameters<typeof r2.put>[2]) => {
          if (key === watchCurrent) throw new Error("storage unavailable");
          return operation === "get" ? r2.get(key) : r2.put(key, value, options);
        },
      },
    };
    const failed = await handleInternalAcks(ackRequest(), outage, taskDO);
    assert.equal(failed.status, 503);
    assert.equal((await taskDO.getTask(validAckBody.job_id))?.status, "claimed");
    assert.equal(r2.fixtures[watchCurrent], undefined);

    const retry = await handleInternalAcks(ackRequest(), env, taskDO);
    assert.equal(retry.status, 200);
    assert.equal(r2.writes.filter(({ key }) => key.startsWith("v2/snapshots/")).length, 1);
    assert.equal((await taskDO.getTask(validAckBody.job_id))?.status, "succeeded");
    assert.ok(r2.fixtures[watchCurrent]);
  });
}

test("an accepted success can be replayed without publishing again", async () => {
  const { env, r2 } = makeEnv();
  const taskDO = await claimedTask();
  const first = await handleInternalAcks(ackRequest(), env, taskDO);
  assert.equal(first.status, 200);
  const initial = await first.json();
  const writes = r2.writes.length;
  const retry = await handleInternalAcks(ackRequest(), env, taskDO);
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), initial);
  assert.equal(r2.writes.length, writes);

  const late = await handleInternalAcks(ackRequest({ ...validAckBody, status: "failed" }), env, taskDO);
  assert.equal(late.status, 409);
  assert.equal(r2.writes.length, writes);
});

test("a successful ack must contain exactly one nonempty board matching the claimed job", async () => {
  const { env, r2 } = makeEnv();
  const taskDO = await claimedTask();
  const board = validAckBody.boards[0];
  for (const patch of [
    { boards: [] },
    { boards: [board, board] },
    { boards: [{ ...board, items: [] }] },
    { boards: [{ ...board, hashid: "Jb0vmloB1G" }] },
    { source: "rebang", category: "rebang", boards: [{ ...board, hashid: "L4MdA5ldxD" }] },
    { status: "invalid" },
  ]) {
    const res = await handleInternalAcks(ackRequest({ ...validAckBody, ...patch }), env, taskDO);
    assert.equal(res.status, 422, JSON.stringify(patch));
  }
  assert.deepEqual(r2.fixtures, {});
  assert.equal((await taskDO.getTask(validAckBody.job_id))?.status, "claimed");
});

test("a stale claim cannot write a snapshot or current even before lease cleanup", async () => {
  const { env, r2 } = makeEnv();
  const taskDO = await claimedTask(validAckBody, 0);
  const res = await handleInternalAcks(ackRequest(), env, taskDO);
  assert.equal(res.status, 409);
  assert.deepEqual(r2.fixtures, {});
});

test("a delayed valid job is archived without replacing an equal or newer current", async () => {
  for (const source_fetched_at of ["2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z"]) {
    const { env, r2 } = makeEnv();
    const taskDO = await claimedTask();
    const current = {
      boards: [{
        hashid: validAckBody.boards[0].hashid,
        source_fetched_at: "2026-01-02T00:00:00Z",
        items: [{ title: "newer", url: "https://example.com/current" }],
      }],
    };
    await r2.put(watchCurrent, JSON.stringify(current));
    const res = await handleInternalAcks(ackRequest({ ...validAckBody, source_fetched_at }), env, taskDO);
    assert.equal(res.status, 200);
    assert.deepEqual(r2.fixtures[watchCurrent], current);
    assert.ok(r2.fixtures[(await res.json()).result_ref]);
  }
});

test("ack merges a competing current write instead of clobbering the other board", async () => {
  const { env, r2 } = makeEnv();
  const taskDO = await claimedTask();
  await r2.put(watchCurrent, JSON.stringify({ boards: [] }));
  const concurrent = {
    hashid: "Jb0vmloB1G",
    items: [{ title: "other", url: "https://example.com/other" }],
    source_fetched_at: "2026-01-01T00:00:00Z",
  };
  const originalPut = r2.put;
  let competing = true;
  r2.put = async (key, value, options) => {
    if (key === watchCurrent && competing) {
      competing = false;
      await originalPut(key, JSON.stringify({ boards: [concurrent] }));
    }
    return originalPut(key, value, options);
  };
  const res = await handleInternalAcks(ackRequest(), env, taskDO);
  assert.equal(res.status, 200);
  const { boards } = r2.fixtures[watchCurrent] as { boards: typeof concurrent[] };
  assert.equal(boards.length, 2);
  assert.deepEqual(boards.find(b => b.hashid === concurrent.hashid), concurrent);
});

test("single-board publication refreshes shard metadata without advancing the capture time to upload time", async () => {
  const { env, r2 } = makeEnv();
  const taskDO = await claimedTask();
  await r2.put(watchCurrent, JSON.stringify({
    category: "watch", schema_version: "2.0", shard: 0,
    generated_at: "2026-01-01T00:00:00Z",
    counts: { attempted: 2, succeeded: 1, served: 2, degraded: 1 },
    boards: [
      { hashid: "Jb0vmloB1G", items: [{ title: "other", url: "https://example.com/b" }] },
      { ...validAckBody.boards[0], source_fetched_at: "2026-01-01T00:00:00Z", degraded: true },
    ],
  }));
  const fetched = "2026-01-02T00:00:00.000Z";
  const res = await handleInternalAcks(ackRequest({ ...validAckBody, source_fetched_at: fetched }), env, taskDO);
  assert.equal(res.status, 200);
  const current = r2.fixtures[watchCurrent] as Record<string, unknown>;
  assert.equal(current.generated_at, fetched);
  assert.deepEqual(current.counts, { attempted: 1, succeeded: 1, served: 2, degraded: 0 });
});

test("a legacy ack without capture time cannot win just because upload happened later", async () => {
  const { env, r2 } = makeEnv();
  const claimedAt = Date.now() - 10_000;
  const taskDO = await claimedTask(validAckBody, 300_000, claimedAt);
  const captured = new Date(claimedAt + 5_000).toISOString();
  const current = { boards: [{ ...validAckBody.boards[0], source_fetched_at: captured }] };
  await r2.put(watchCurrent, JSON.stringify(current));
  const res = await handleInternalAcks(ackRequest(), env, taskDO);
  assert.equal(res.status, 200);
  assert.deepEqual(r2.fixtures[watchCurrent], current);
});
