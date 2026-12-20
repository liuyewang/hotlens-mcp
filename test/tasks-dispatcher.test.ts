import { SERVICE_BOARDS } from "../src/archive/fromService.ts";
import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyUpstream,
  deriveRunSlot,
  dispatchScheduled,
  liveUpstreamFetch,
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
      return fixtures[key] ? { etag: "test-etag", json: async () => structuredClone(fixtures[key]) } : null;
    },
    async put(key: string, value: string, options?: { onlyIf?: { etagDoesNotMatch?: string } }) {
      if (options?.onlyIf?.etagDoesNotMatch === "*" && key in fixtures) return null;
      fixtures[key] = JSON.parse(value);
      return {};
    },
    async delete(key: string) {
      delete fixtures[key];
    },
  };
}

function memoryDO() {
  type NewTask = Parameters<NonNullable<DispatchEnv["TASK_DO"]>["createTask"]>[0];
  const tasks = new Map<string, NewTask>();
  return {
    async createTask(input: NewTask) {
      if (!tasks.has(input.job_id)) tasks.set(input.job_id, structuredClone(input));
      return tasks.get(input.job_id);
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

test("live fetch respects upstream error flags even on HTTP 200; transport failures stay distinct", async (t) => {
  const responses = [
    { error: true, status: 100300, data: { items: [] } },
    { error: true, status: 100202, data: { items: [OK_ITEM] } },
  ];
  t.mock.method(globalThis, "fetch", async () => {
    const body = responses.shift();
    if (!body) throw new TypeError("network down");
    return Response.json(body);
  });
  for (const expected of ["http", "http", "network"]) {
    assert.equal(classifyUpstream(await liveUpstreamFetch("test", "KqndgxeLl9")), expected);
  }
});

test("cloud snapshots keep watchlist item shape and the time of collection", async (t) => {
  const { env, r2 } = makeEnv();
  const start = Date.now();
  t.mock.method(globalThis, "fetch", async () => Response.json({
    error: false,
    data: { items: [{ ...OK_ITEM, rank: 0, description: "detail", raw: "private field" }] },
  }));
  await dispatchScheduled(env, 0, (hashid) => liveUpstreamFetch("test", hashid));
  const snapshot = r2.fixtures["v2/sources/watch/current.json"] as { boards: Array<{
    hashid: string; items: unknown[]; groups: string[]; group: string;
    source_fetched_at: string; last_success_at: string; last_attempt_at: string;
  }> };
  const weibo = snapshot.boards.find((board) => board.hashid === "KqndgxeLl9")!;
  assert.deepEqual(weibo.items, [{ ...OK_ITEM, extra: "", description: "detail" }]);
  assert.deepEqual(weibo.groups, ["news"]);
  assert.equal(weibo.group, "news");
  assert.ok(Date.parse(weibo.source_fetched_at) >= start);
  assert.equal(weibo.last_success_at, weibo.source_fetched_at);
  assert.equal(weibo.last_attempt_at, "1970-01-01T00:00:00.000Z");
});

// --- dispatch -----------------------------------------------------------------

test("each slot schedules exactly the three configured rebang targets independently of watch", async () => {
  const { env, taskDO } = makeEnv();
  const fetched: string[] = [];
  const fetchOk = async (hashid: string) => {
    fetched.push(hashid);
    return { status: 200, items: [OK_ITEM] };
  };
  const morning = Date.parse("2026-12-09T00:00:00Z");
  const evening = Date.parse("2026-12-09T12:00:00Z");
  await dispatchScheduled(env, morning, fetchOk);
  await dispatchScheduled({ ...env, TOPHUB_KEY: undefined }, evening, fetchOk);
  await dispatchScheduled({ ...env, TOPHUB_KEY: undefined }, evening, fetchOk);

  const targets = ["L4MdA5ldxD", "ARe1QZ2e7n", "WxPub00001"];
  assert.equal(fetched.length, 31);
  assert.ok(targets.every((id) => !fetched.includes(id)));
  const jobs = [...taskDO.tasks.values()].filter((job) => job.source === "rebang");
  assert.deepEqual(new Set(jobs), new Set(["2026-12-09-0800", "2026-12-09-2000"].flatMap((slot) =>
    targets.map((hashid) => ({
      job_id: `${slot}:rebang:${hashid}`, source: "rebang", hashid, run_slot: slot, failure_class: null,
    })),
  )));
});

test("cloud rebang cutover stops only Mac board jobs and requires the browser binding", async () => {
  const { env, taskDO } = makeEnv({ HOTLENS_REBANG_MODE: "cloud" });
  const browser = { quickAction: async (): Promise<Response> => { throw Error("unexpected browser run"); } };
  for (const hour of [0, 12]) {
    const report = await dispatchScheduled({ ...env, BROWSER: browser }, Date.UTC(2026, 11, 20, hour),
      async id => id === "Jb0vmloB1G" ? { status: 500 } : { status: 200, items: [OK_ITEM] });
    assert.equal(report.attempted, 31);
    assert.equal(report.succeeded, 30);
  }
  assert.deepEqual([...taskDO.tasks.values()].map(t => t.source), ["watch", "watch"]);
  // A missing binding must keep the existing Mac dispatch path available.
  await dispatchScheduled(env, Date.UTC(2026, 11, 21), async () => ({ status: 200, items: [OK_ITEM] }));
  assert.equal([...taskDO.tasks.values()].filter(t => t.source === "rebang").length, 3);
});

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
  const fallbacks = [...taskDO.tasks.values()].filter((job) => job.source === "watch");
  assert.equal(fallbacks.length, 2);
  for (const f of fallbacks) {
    assert.equal(f.source, "watch");
    assert.ok(f.failure_class === "http" || f.failure_class === "network");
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
  assert.equal(taskDO.tasks.size, report.attempted + 3);
});

test("missing task or storage bindings prevent paid fetches", async () => {
  for (const override of [{ TASK_DO: undefined }, { SNAPSHOTS: undefined }]) {
    const { env } = makeEnv(override);
    let calls = 0;
    await assert.rejects(dispatchScheduled(env, 0, async () => {
      calls++;
      return { status: 200, items: [OK_ITEM] };
    }), /binding/);
    assert.equal(calls, 0);
  }
});

test("an unreadable current snapshot cannot be replaced by a successful fragment", async () => {
  const { env, r2 } = makeEnv();
  r2.get = async () => ({ etag: "broken", json: async () => { throw new Error("broken snapshot"); } });
  await assert.rejects(dispatchScheduled(env, 0, async (id) =>
    id === "KqndgxeLl9" ? { status: 200, items: [OK_ITEM] } : { status: 500 },
  ), /broken snapshot/);
  assert.deepEqual(r2.fixtures, {});
});

test("a failed watch run marks last-good stale without advancing its collection time", async () => {
  const { env, r2 } = makeEnv();
  const current = "v2/sources/watch/current.json";
  const previous = {
    hashid: "KqndgxeLl9", items: [OK_ITEM], source_fetched_at: "2026-12-08T12:00:00.000Z",
  };
  r2.fixtures[current] = { boards: [previous] };
  const attempted = "2026-12-09T00:00:00.000Z";
  await dispatchScheduled(env, Date.parse(attempted), async () => ({ status: 500 }));
  const snapshot = r2.fixtures[current] as { boards: unknown[] };
  assert.deepEqual(snapshot.boards, [{
    ...previous, last_attempt_at: attempted, stale: true, degraded: true, last_error: "http",
  }]);
});

test("delayed watch successes and failures cannot replace or downgrade newer boards", async () => {
  const { env, r2 } = makeEnv();
  const current = "v2/sources/watch/current.json";
  const newer = ["KqndgxeLl9", "Jb0vmloB1G"].map((hashid) => ({
    hashid, items: [OK_ITEM], source_fetched_at: "2025-12-09T12:00:00.000Z",
  }));
  r2.fixtures[current] = { boards: newer };
  await dispatchScheduled(env, Date.parse("2025-12-09T00:00:00Z"), async (hashid) =>
    hashid === "KqndgxeLl9" ? { status: 200, items: [{ ...OK_ITEM, title: "older" }] } : { status: 500 },
  );
  const snapshot = r2.fixtures[current] as { boards: unknown[] };
  assert.deepEqual(snapshot.boards, newer);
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
  const records = [...taskDO.tasks.values()];
  assert.ok(records.length > 0);
  for (const record of records) {
    assert.equal(record.job_id, `${record.run_slot}:${record.source}:${record.hashid}`);
    assert.equal(record.run_slot, "2026-12-09-0800");
  }
});

test("repeated dispatch cannot overwrite an immutable snapshot for the same slot", async () => {
  const { env, r2 } = makeEnv();
  const okFetch = async () => ({ status: 200, data: { items: [OK_ITEM] } });
  await dispatchScheduled(env, Date.parse("2026-12-09T00:00:00.000Z"), okFetch);
  await dispatchScheduled(env, Date.parse("2026-12-09T00:05:00.000Z"), okFetch);
  const snapshots = Object.keys(r2.fixtures).filter((k) => k.startsWith("v2/snapshots/"));
  assert.equal(snapshots.length, 1);
  assert.equal((r2.fixtures[snapshots[0]] as { attempted_at: string }).attempted_at, "2026-12-09T00:00:00.000Z");
});

test("failure ledger outage cannot discard already collected paid results", async () => {
  const { env, taskDO, r2 } = makeEnv();
  const create = taskDO.createTask;
  taskDO.createTask = async input => {
    if (input.source === "watch") throw new Error("failure ledger unavailable");
    return create(input);
  };
  await assert.rejects(dispatchScheduled(env, 0, async hashid =>
    hashid === "KqndgxeLl9" ? { status: 500 } : { status: 200, items: [OK_ITEM] }
  ), /failure ledger unavailable/);
  const current = r2.fixtures["v2/sources/watch/current.json"] as { boards: unknown[] };
  assert.equal(current?.boards.length, 30);
});

test("brief evening updates four boards, preserves the rest and recovers next morning", async () => {
  const { env, r2, taskDO } = makeEnv({ HOTLENS_EVENING_SCOPE: "brief" });
  const current = () => r2.fixtures["v2/sources/watch/current.json"] as {
    boards: { hashid: string; degraded: boolean; source_fetched_at: string }[];
    counts: Record<string, number>;
  };
  const ok = async () => ({ status: 200, items: [OK_ITEM] });
  const start = Date.parse("2026-12-09T00:00:00Z");
  assert.equal((await dispatchScheduled(env, start, ok)).succeeded, 31);
  const morning = current();
  const fetched: string[] = [];
  const evening = start + 12 * 3600000;
  await dispatchScheduled(env, evening, async (id) => {
    fetched.push(id);
    return id === SERVICE_BOARDS.weibo ? { status: 503 } : ok();
  });
  assert.deepEqual(fetched.sort(), Object.values(SERVICE_BOARDS).sort());
  assert.deepEqual(current().counts, { attempted: 4, succeeded: 3, served: 31, degraded: 1 });
  for (const board of current().boards) {
    const old = morning.boards.find(b => b.hashid === board.hashid)!;
    if (!fetched.includes(board.hashid)) assert.deepEqual(board, old);
    else if (board.hashid === SERVICE_BOARDS.weibo) {
      assert.ok(board.degraded);
      assert.equal(board.source_fetched_at, old.source_fetched_at);
    } else assert.equal(board.source_fetched_at, new Date(evening).toISOString());
  }
  assert.equal([...taskDO.tasks.values()].filter(t => t.source === "rebang").length, 6);
  assert.ok(taskDO.tasks.has("2026-12-09-2000:watch:" + SERVICE_BOARDS.weibo));
  assert.equal((await dispatchScheduled(env, start + 24 * 3600000, ok)).succeeded, 31);
  assert.equal(current().counts.degraded, 0);
  assert.equal((await dispatchScheduled(makeEnv().env, evening, ok)).succeeded, 31);
});
