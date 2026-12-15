import assert from "node:assert/strict";
import test from "node:test";
import { HotlensTaskDO, FencingError } from "../worker/src/tasks-do.ts";

/** In-memory durable-object state stub aligned to the storage surface the DO uses. */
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

const NOW = 1_733_760_000_000; // fixed epoch ms, 2026-12-09T08:00:00.000Z

function makeDO(env: Record<string, unknown> = {}) {
  return new HotlensTaskDO(memoryState(), env as never);
}

const baseCreate = {
  source: "watch",
  hashid: "A",
  failure_class: "network" as const,
  run_slot: "2026-12-09:08",
};

test("createTask is idempotent: duplicate job_id returns the original record", async () => {
  const do_ = makeDO();
  await do_.createTask({ job_id: "s1:watch:A", ...baseCreate });
  const again = await do_.createTask({ job_id: "s1:watch:A", ...baseCreate });
  const stored = await do_.getTask("s1:watch:A");
  assert.equal(stored?.status, "pending");
  assert.equal(stored?.attempts, 0);
  assert.equal(again.job_id, "s1:watch:A");
  assert.equal(again.created_at, stored?.created_at);
});

test("claim is atomic: second consumer is rejected while the lease is live", async () => {
  const do_ = makeDO();
  await do_.createTask({ job_id: "s1:watch:A", ...baseCreate });
  const first = await do_.claim({
    consumer_id: "c1",
    source: "watch",
    job_ids: ["s1:watch:A"],
    lease_ms: 300_000,
    now: NOW,
  });
  assert.equal(first[0].job_id, "s1:watch:A");
  assert.equal(first[0].attempts, 1);
  const second = await do_.claim({
    consumer_id: "c2",
    source: "watch",
    job_ids: ["s1:watch:A"],
    lease_ms: 300_000,
    now: NOW,
  });
  assert.equal(second.length, 0);
  await assert.rejects(
    () => do_.ack({ consumer_id: "c2", fencing_token: "stale", job_id: "s1:watch:A", status: "succeeded" }),
    (err: unknown) => err instanceof FencingError && err.status === 409,
  );
});

test("expired lease can be reclaimed; fencing version increments and stale owner is rejected", async () => {
  const do_ = makeDO();
  await do_.createTask({ job_id: "s1:watch:A", ...baseCreate });
  await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["s1:watch:A"], lease_ms: 300_000, now: NOW });
  const reclaimed = await do_.claim({
    consumer_id: "c2",
    source: "watch",
    job_ids: ["s1:watch:A"],
    lease_ms: 300_000,
    now: NOW + 300_001,
  });
  assert.equal(reclaimed.length, 1);
  assert.equal(reclaimed[0].fencing_token, "c2:2");
  await assert.rejects(
    () =>
      do_.ack({
        consumer_id: "c1",
        fencing_token: "c1:1",
        job_id: "s1:watch:A",
        status: "succeeded",
      }),
    (err: unknown) => err instanceof FencingError && err.status === 409,
  );
});

test("backoff after a failed attempt stays within ±20% jitter around the capped delay", async () => {
  const do_ = makeDO();
  await do_.createTask({ job_id: "s1:watch:A", ...baseCreate });
  await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["s1:watch:A"], lease_ms: 300_000, now: NOW });
  const t0 = Date.now();
  await do_.ack({ consumer_id: "c1", fencing_token: "c1:1", job_id: "s1:watch:A", status: "failed", last_error: "boom" });
  const record = await do_.getTask("s1:watch:A");
  assert.equal(record?.status, "pending");
  const next = Date.parse(record?.next_attempt_at ?? "");
  const base = 30_000; // 30s * 2^(1-1)
  assert.ok(next >= t0 + 0.8 * base, `next ${next} too early`);
  assert.ok(next <= t0 + 1.2 * base, `next ${next} too late`);
});

test("max attempts exhausted transitions to failed and is never reclaimed", async () => {
  const do_ = makeDO();
  await do_.createTask({ job_id: "s1:watch:B", ...baseCreate, hashid: "B" });
  const reclaimAt = Date.now() + 60 * 60_000; // past every pending backoff window
  for (let i = 1; i <= 5; i += 1) {
    await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["s1:watch:B"], lease_ms: 300_000, now: reclaimAt });
    await do_.ack({ consumer_id: "c1", fencing_token: `c1:${i}`, job_id: "s1:watch:B", status: "failed", last_error: `flaky ${i}` });
  }
  const record = await do_.getTask("s1:watch:B");
  assert.equal(record?.status, "failed");
  const reclaim = await do_.claim({ consumer_id: "c2", source: "watch", job_ids: ["s1:watch:B"], lease_ms: 300_000, now: NOW });
  assert.equal(reclaim.length, 0);
});

test("succeeded ack is idempotent: repeat success does not rewrite result_ref", async () => {
  const do_ = makeDO();
  await do_.createTask({ job_id: "s1:watch:C", ...baseCreate, hashid: "C" });
  await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["s1:watch:C"], lease_ms: 300_000, now: NOW });
  await do_.ack({
    consumer_id: "c1",
    fencing_token: "c1:1",
    job_id: "s1:watch:C",
    status: "succeeded",
    result_ref: "r2026-12-09/A",
    content_hash: "hash-one",
  });
  await do_.ack({
    consumer_id: "c1",
    fencing_token: "c1:1",
    job_id: "s1:watch:C",
    status: "succeeded",
    result_ref: "r2026-12-09/B",
    content_hash: "hash-two",
  });
  const record = await do_.getTask("s1:watch:C");
  assert.equal(record?.status, "succeeded");
  assert.equal(record?.result_ref, "r2026-12-09/A");
  assert.equal(record?.content_hash, "hash-one");
});

test("listEligible excludes active leases, terminal tasks, and unripe backoff slots", async () => {
  const do_ = makeDO();
  // A: pending, eligible now.
  await do_.createTask({ job_id: "slot:watch:A", ...baseCreate, hashid: "A" });
  // B: claimed under a live lease.
  await do_.createTask({ job_id: "slot:watch:B", ...baseCreate, hashid: "B" });
  await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["slot:watch:B"], lease_ms: 300_000, now: NOW });
  // C: succeeded terminal.
  await do_.createTask({ job_id: "slot:watch:C", ...baseCreate, hashid: "C" });
  await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["slot:watch:C"], lease_ms: 300_000, now: NOW });
  await do_.ack({ consumer_id: "c1", fencing_token: "c1:1", job_id: "slot:watch:C", status: "succeeded", result_ref: "r" });
  // D: pending but next_attempt_at still in the future.
  await do_.createTask({ job_id: "slot:watch:D", ...baseCreate, hashid: "D" });
  await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["slot:watch:D"], lease_ms: 300_000, now: NOW });
  await do_.ack({ consumer_id: "c1", fencing_token: "c1:1", job_id: "slot:watch:D", status: "failed", last_error: "x" });

  const eligible = await do_.listEligible("watch", 10, NOW);
  assert.deepEqual(eligible.map((t) => t.job_id), ["slot:watch:A"]);
});

test("alarm releases expired leases: under max returns to pending with backoff", async () => {
  const do_ = makeDO();
  await do_.createTask({ job_id: "slot:watch:E", ...baseCreate, hashid: "E" });
  await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["slot:watch:E"], lease_ms: 300_000, now: NOW });
  await do_.alarm(NOW + 300_001);
  const record = await do_.getTask("slot:watch:E");
  assert.equal(record?.status, "pending");
  assert.equal(record?.owner_id, null);
  assert.ok(record?.next_attempt_at);
});

test("claim honors the backoff gate even when job_ids are passed explicitly", async () => {
  const do_ = makeDO();
  await do_.createTask({ job_id: "slot:watch:F", ...baseCreate, hashid: "F" });
  await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["slot:watch:F"], lease_ms: 300_000, now: NOW });
  await do_.ack({ consumer_id: "c1", fencing_token: "c1:1", job_id: "slot:watch:F", status: "failed", last_error: "x" });
  const retry = await do_.claim({
    consumer_id: "c2",
    source: "watch",
    job_ids: ["slot:watch:F"],
    lease_ms: 300_000,
    now: NOW,
  });
  assert.equal(retry.length, 0);
});

test("terminal failed rejects a late succeeded ack and releases owner/lease", async () => {
  const do_ = makeDO({ TASK_MAX_ATTEMPTS: 2 });
  await do_.createTask({ job_id: "slot:watch:G", ...baseCreate, hashid: "G" });
  await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["slot:watch:G"], lease_ms: 300_000, now: NOW });
  await do_.ack({ consumer_id: "c1", fencing_token: "c1:1", job_id: "slot:watch:G", status: "failed", last_error: "flaky 1" });
  await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["slot:watch:G"], lease_ms: 300_000, now: Date.now() + 60_000 });
  await do_.ack({ consumer_id: "c1", fencing_token: "c1:2", job_id: "slot:watch:G", status: "failed", last_error: "flaky 2" });
  const dead = await do_.getTask("slot:watch:G");
  assert.equal(dead?.status, "failed");
  assert.equal(dead?.owner_id, null);
  assert.equal(dead?.lease_deadline, null);
  await assert.rejects(
    () =>
      do_.ack({
        consumer_id: "c1",
        fencing_token: "c1:2",
        job_id: "slot:watch:G",
        status: "succeeded",
        result_ref: "late-r",
      }),
    (err: unknown) => err instanceof FencingError && err.status === 409,
  );
  assert.equal((await do_.getTask("slot:watch:G"))?.result_ref, null);
});

test("succeeded terminal releases owner/lease; a late ack cannot rewrite the last-good result", async () => {
  const do_ = makeDO();
  await do_.createTask({ job_id: "slot:watch:H", ...baseCreate, hashid: "H" });
  await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["slot:watch:H"], lease_ms: 300_000, now: NOW });
  await do_.ack({ consumer_id: "c1", fencing_token: "c1:1", job_id: "slot:watch:H", status: "succeeded", result_ref: "r1" });
  const done = await do_.getTask("slot:watch:H");
  assert.equal(done?.owner_id, null);
  assert.equal(done?.lease_deadline, null);
  await do_.ack({ consumer_id: "c2", fencing_token: "c2:1", job_id: "slot:watch:H", status: "succeeded", result_ref: "r2" });
  const after = await do_.getTask("slot:watch:H");
  assert.equal(after?.status, "succeeded");
  assert.equal(after?.result_ref, "r1");
});

test("stored last_error redacts bearer, JSON, query, and env-export secret forms", async () => {
  const do_ = makeDO();
  await do_.createTask({ job_id: "slot:watch:I", ...baseCreate, hashid: "I" });
  await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["slot:watch:I"], lease_ms: 300_000, now: NOW });
  await do_.ack({
    consumer_id: "c1",
    fencing_token: "c1:1",
    job_id: "slot:watch:I",
    status: "failed",
    last_error: [
      "Authorization: Bearer sk-abcd1234efgh",
      'upstream returned {"token":"tkn-xyz789"}',
      "GET https://api.example.com/?key=qwerty123&tab=x",
      "env export TOPHUB_KEY=top-secret-999",
    ].join(" | "),
  });
  const stored = (await do_.getTask("slot:watch:I"))?.last_error ?? "";
  for (const leak of ["sk-abcd1234efgh", "tkn-xyz789", "qwerty123", "top-secret-999"]) {
    assert.ok(!stored.includes(leak), `secret leaked: ${leak}`);
  }
  assert.match(stored, /\[redacted\]/);
});

test("alarm terminal failed releases owner and lease", async () => {
  const do_ = makeDO({ TASK_MAX_ATTEMPTS: 1 });
  await do_.createTask({ job_id: "slot:watch:J", ...baseCreate, hashid: "J" });
  await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["slot:watch:J"], lease_ms: 300_000, now: NOW });
  await do_.alarm(NOW + 300_001);
  const dead = await do_.getTask("slot:watch:J");
  assert.equal(dead?.status, "failed");
  assert.equal(dead?.owner_id, null);
  assert.equal(dead?.lease_deadline, null);
});

test("expired terminal rejects a late ack instead of reviving the task", async () => {
  const map = new Map<string, unknown>();
  const state = {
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
      setAlarm() {},
    },
  };
  const do_ = new HotlensTaskDO(state, {});
  map.set("task:slot:watch:K", {
    job_id: "slot:watch:K",
    source: "watch",
    hashid: "K",
    failure_class: null,
    status: "expired",
    owner_id: "c1",
    fencing_version: 3,
    lease_deadline: null,
    attempts: 1,
    max_attempts: 5,
    next_attempt_at: null,
    result_ref: null,
    content_hash: null,
    last_error: null,
    created_at: "",
    updated_at: "",
    finished_at: null,
  });
  await assert.rejects(
    () => do_.ack({ consumer_id: "c1", fencing_token: "c1:3", job_id: "slot:watch:K", status: "succeeded" }),
    (err: unknown) => err instanceof FencingError && err.status === 409,
  );
});

test("bare prose secret value is redacted in both stored and returned records", async () => {
  const do_ = makeDO();
  await do_.createTask({ job_id: "slot:watch:L", ...baseCreate, hashid: "L" });
  await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["slot:watch:L"], lease_ms: 300_000, now: NOW });
  const acked = await do_.ack({
    consumer_id: "c1",
    fencing_token: "c1:1",
    job_id: "slot:watch:L",
    status: "failed",
    last_error: "upstream failed: token tkn-xyz789 and the key point stays readable",
  });
  const stored = (await do_.getTask("slot:watch:L"))?.last_error ?? "";
  assert.ok(!stored.includes("tkn-xyz789"), "stored record leaks bare prose secret");
  assert.ok(!acked.last_error?.includes("tkn-xyz789"), "returned record leaks bare prose secret");
  // Plain prose must not be over-redacted.
  assert.match(stored, /key point stays readable/);
});

test("a Mac waking after one 12-hour collection cycle cannot claim obsolete work", async () => {
  const tasks = makeDO();
  const job_id = "old:rebang:A";
  const task = await tasks.createTask({ ...baseCreate, job_id, source: "rebang", failure_class: null });
  const now = Date.parse(task.created_at) + 12 * 60 * 60 * 1000;
  assert.deepEqual(await tasks.listEligible("rebang", 10, now), []);
  assert.deepEqual(await tasks.claim({ job_ids: [job_id], source: "rebang", consumer_id: "mac", lease_ms: 300000, now }), []);
  assert.equal((await tasks.getTask(job_id))?.status, "expired");
});

test("lease expiry cannot exceed retry cap or keep waking an idle coordinator", async () => {
  const state = memoryState();
  let alarms = 0;
  state.storage.setAlarm = () => { alarms++; };
  const tasks = new HotlensTaskDO(state, { TASK_MAX_ATTEMPTS: 1 });
  const job_id = "one:rebang:A";
  await tasks.createTask({ ...baseCreate, job_id, source: "rebang", failure_class: null });
  const claim = { consumer_id: "mac", source: "rebang", job_ids: [job_id], lease_ms: 5000, now: Date.now() };
  assert.equal((await tasks.claim(claim)).length, 1);
  assert.equal((await tasks.claim({ ...claim, now: claim.now + 5001 })).length, 0);
  await tasks.alarm(claim.now + 6000);
  assert.equal((await tasks.getTask(job_id))?.status, "failed");
  assert.equal(alarms, 1);
});
