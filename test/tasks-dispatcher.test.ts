import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyUpstream,
  deriveRunSlot,
  dispatchScheduled,
  type DispatchEnv,
  type UpstreamResult,
} from "../worker/src/tasks-dispatcher.ts";
import worker from "../worker/src/index.ts";

// --- fakes -------------------------------------------------------------------

function memoryR2() {
  const fixtures: Record<string, unknown> = {};
  return {
    fixtures,
    async get(key: string) {
      return fixtures[key] ? { json: async () => structuredClone(fixtures[key]) } : null;
    },
    async put(key: string, value: string) {
      fixtures[key] = JSON.parse(value);
    },
    async delete(key: string) {
      delete fixtures[key];
    },
  };
}

function memoryDO() {
  const tasks = new Map<string, unknown>();
  return {
    async createTask(input: unknown) {
      const t = input as { job_id: string };
      if (!tasks.has(t.job_id)) tasks.set(t.job_id, structuredClone(input));
      return tasks.get(t.job_id);
    },
    async getTask(job_id: string) {
      return tasks.get(job_id) ?? null;
    },
    tasks,
  };
}

function makeEnv(overrides: Partial<DispatchEnv> = {}) {
  const r2 = memoryR2();
  const taskDO = memoryDO();
  return {
    r2,
    taskDO,
    env: {
      TOPHUB_KEY: "test-tophub-key",
      SNAPSHOTS: r2,
      TASK_DO: taskDO,
      ...overrides,
    } as DispatchEnv,
  };
}

const OK_ITEM = { rank: 1, title: "hot item", url: "https://example.com/item" };

// --- classify ----------------------------------------------------------------

test("classifyUpstream maps upstream outcomes to failure classes", () => {
  assert.equal(
    classifyUpstream({ ok: true, status: 200, items: [OK_ITEM] }),
    null,
  );
  assert.equal(classifyUpstream({ status: 500 }), "http");
  assert.equal(classifyUpstream({ status: 503, error: "boom" }), "http");
  assert.equal(classifyUpstream({ status: 200, items: [] }), "schema");
  assert.equal(classifyUpstream({ status: 200, items: "not-an-array" }), "schema");
});

test("insufficient-funds upstream error is not an empty success", () => {
  const result: UpstreamResult = {
    status: 200,
    error: { code: 100300, message: "InsufficientFunds" },
    items: [],
  };
  assert.notEqual(classifyUpstream(result), null);
});

// --- dispatch -----------------------------------------------------------------

test("dispatch writes ok boards and creates DO fallback tasks for failures", async () => {
  const { env, taskDO } = makeEnv();
  const seen: string[] = [];
  const report = await dispatchScheduled(env, 0, async (hashid) => {
    seen.push(hashid);
    if (hashid === "Jb0vmloB1G") return { status: 500 };
    if (hashid === "mproPpoq6O") throw new Error("connect ECONNREFUSED");
    return { status: 200, data: { items: [OK_ITEM] } };
  });

  assert.ok(report.attempted >= 3);
  assert.equal(report.succeeded, report.attempted - 2);
  const fallbackByHash = Object.fromEntries(
    report.fallback.map((f) => [f.hashid, f.failure_class]),
  );
  assert.equal(fallbackByHash["Jb0vmloB1G"], "http");
  assert.equal(fallbackByHash["mproPpoq6O"], "network");

  // Fallback tasks land in the DO with the right source and failure class.
  const fallbacks = [...taskDO.tasks.values()] as Array<{
    source: string;
    hashid: string;
    failure_class: string;
  }>;
  assert.equal(fallbacks.length, 2);
  for (const f of fallbacks) {
    assert.equal(f.source, "watch");
    assert.ok(["http", "network"].includes(f.failure_class));
  }
  // Out-of-registry boards are never reached upstream.
  assert.ok(!seen.includes("L4MdA5ldxD"));
});

test("partial success reconciles current: good boards survive, failed keep last-good freshness", async () => {
  const { env, r2 } = makeEnv();
  const oldFetchedAt = "2026-12-01T00:00:00.000Z";
  await env.SNAPSHOTS!.put(
    "v2/sources/watch/current.json",
    JSON.stringify({
      schema_version: "2.0",
      category: "watch",
      boards: [
        {
          hashid: "KqndgxeLl9",
          name: "微博",
          display: "热搜榜",
          domain: "s.weibo.com",
          items: [{ rank: 1, title: "old-weibo", url: "https://old.w" }],
          source_fetched_at: oldFetchedAt,
        },
        {
          hashid: "Jb0vmloB1G",
          name: "百度",
          display: "实时热点",
          domain: "baidu.com",
          items: [{ rank: 1, title: "old-baidu", url: "https://old.b" }],
          source_fetched_at: oldFetchedAt,
        },
      ],
    }),
  );

  const report = await dispatchScheduled(
    env,
    Date.parse("2026-12-09T00:00:00.000Z"),
    async (hashid) => {
    if (hashid === "KqndgxeLl9") return { status: 200, data: { items: [OK_ITEM] } };
    return { status: 500 };
  });
  assert.equal(report.succeeded, 1);
  assert.equal(report.fallback.length, report.attempted - 1);

  const current = await (await env.SNAPSHOTS!.get("v2/sources/watch/current.json"))!
    .json() as { boards: Array<Record<string, unknown>> };
  assert.equal(current.boards.length, 2);

  const okBoard = current.boards.find((b) => b.hashid === "KqndgxeLl9")!;
  assert.deepEqual(okBoard.items, [OK_ITEM]);
  assert.notEqual(okBoard.source_fetched_at, oldFetchedAt);

  const failedBoard = current.boards.find((b) => b.hashid === "Jb0vmloB1G")!;
  assert.deepEqual(failedBoard.items, [{ rank: 1, title: "old-baidu", url: "https://old.b" }]);
  assert.equal(failedBoard.source_fetched_at, oldFetchedAt);
  assert.equal(failedBoard.degraded, true);
  assert.equal(failedBoard.stale, true);
  assert.equal(failedBoard.last_error, "http");

  // Immutable snapshot carries the merged result.
  const snapshotKeys = Object.keys(r2.fixtures).filter((k) => k.startsWith("v2/snapshots/"));
  assert.equal(snapshotKeys.length, 1);
});

test("missing TOPHUB_KEY fails explicitly and falls back without calling upstream", async () => {
  const { env, taskDO } = makeEnv({ TOPHUB_KEY: undefined });
  let upstreamCalled = false;
  const report = await dispatchScheduled(env, 0, async () => {
    upstreamCalled = true;
    return { status: 200, data: { items: [OK_ITEM] } };
  });
  assert.equal(upstreamCalled, false);
  assert.equal(report.succeeded, 0);
  assert.equal(report.fallback.length, report.attempted);
  for (const fallback of report.fallback) assert.equal(fallback.failure_class, "network");
  assert.equal(taskDO.tasks.size, report.attempted);
});

test("scheduled wraps the dispatch promise in ctx.waitUntil", async () => {
  let waited: Promise<unknown> | undefined;
  const ctx = { waitUntil: (p: Promise<unknown>) => { waited = p; } };
  await worker.scheduled({}, {} as never, ctx);
  assert.ok(waited, "scheduled must hand the dispatch promise to waitUntil");
  await waited.catch(() => {
    /* slot/storage failures surface inside waitUntil; wrapper itself must not throw */
  });
});

// --- Task 4 fix round 1: run_slot / job_id 契约（§5.2） ---------------------

test("deriveRunSlot maps the two UTC cron slots to Beijing slot labels", () => {
  const utc = (iso: string) => Date.parse(iso);
  assert.equal(deriveRunSlot(utc("2026-12-09T00:00:00.000Z")), "2026-12-09-0800");
  assert.equal(deriveRunSlot(utc("2026-12-09T12:00:00.000Z")), "2026-12-09-2000");
  // Cross-day: UTC 00 on the 10th is Beijing 08:00 on the 10th, not the 9th.
  assert.equal(deriveRunSlot(utc("2026-12-10T00:00:00.000Z")), "2026-12-10-0800");
});

test("deriveRunSlot rejects undefined slots without faking a 0800 label", () => {
  // UTC 16:00 is Beijing 00:00 the next day — neither 0800 nor 2000.
  assert.throws(() => deriveRunSlot(Date.parse("2026-12-09T16:00:00.000Z")), /slot/);
});

test("fallback task job_id follows slot:source:hashid and run_slot matches", async () => {
  const { env, taskDO } = makeEnv();
  await dispatchScheduled(
    env,
    Date.parse("2026-12-09T00:00:00.000Z"),
    async () => ({ status: 500 }),
  );
  const records = [...taskDO.tasks.values()] as Array<{
    job_id: string;
    source: string;
    hashid: string;
    run_slot: string;
  }>;
  assert.ok(records.length > 0);
  for (const record of records) {
    assert.equal(record.job_id, `${record.run_slot}:watch:${record.hashid}`);
    assert.equal(record.run_slot, "2026-12-09-0800");
  }
});

test("snapshot run_id is stable for the same slot across two dispatches", async () => {
  const { env, r2 } = makeEnv();
  const okFetch = async () => ({ status: 200, data: { items: [OK_ITEM] } });
  await dispatchScheduled(env, Date.parse("2026-12-09T00:00:00.000Z"), okFetch);
  await dispatchScheduled(env, Date.parse("2026-12-09T00:05:00.000Z"), okFetch);
  const snapshots = Object.keys(r2.fixtures).filter((k) => k.startsWith("v2/snapshots/"));
  assert.equal(snapshots.length, 1);
});
