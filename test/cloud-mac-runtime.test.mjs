import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runConsumer } from "../ops/ego-consumer.mjs";
import { build } from "esbuild";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";

const base = "https://api.hotlens.test";
const bindings = {
  HOTLENS_POLL_SECRET: "local-poll",
  HOTLENS_INGEST_SECRET: "local-write",
  TOPHUB_KEY: "local-upstream",
};

async function runtime(t, onFetch = () => {}) {
  const bundle = await build({
    entryPoints: ["worker/src/index.ts"], bundle: true, write: false, format: "esm",
  });
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: bundle.outputFiles[0].text, bindings,
    compatibilityDate: "2026-11-29",
    durableObjects: { TASK_DO: { className: "HotlensTaskDO", useSQLite: true } },
    r2Buckets: ["SNAPSHOTS"], kvNamespaces: ["BRIEFS"],
    // No local credentials or outbound network, including on unexpected URLs.
    outboundService: request => {
      if (onFetch(request) === false) return Response.json({error: true}, {status: 503});
      return Response.json({ data: { items: [
        { rank: 1, title: "local watch", url: "https://example.org/item" },
      ] } });
    },
  }));
  t.after(() => mf.dispose());
  return mf;
}

test("Worker routes authenticated task reads to the SQLite Durable Object", async t => {
  const mf = await runtime(t);
  const path = base + "/internal/tasks?source=rebang";
  assert.equal((await mf.dispatchFetch(path)).status, 401);
  const res = await mf.dispatchFetch(path, { headers: { authorization: "Bearer local-poll" } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { tasks: [] });
});

test("scheduled time selects the slot even on late delivery and queues exactly the three Mac boards", async t => {
  const mf = await runtime(t);
  const worker = await mf.getWorker();
  const slot = { scheduledTime: Date.parse("2026-12-09T12:00:00Z"), cron: "0 12 * * *" };
  const result = await worker.scheduled(slot);
  assert.equal(result.outcome, "ok");
  const res = await mf.dispatchFetch(base + "/internal/tasks?source=rebang", {
    headers: { authorization: "Bearer local-poll" },
  });
  const { tasks } = await res.json();
  assert.deepEqual(tasks.map(task => task.job_id).sort(), [
    "2026-12-09-2000:rebang:ARe1QZ2e7n",
    "2026-12-09-2000:rebang:L4MdA5ldxD",
    "2026-12-09-2000:rebang:WxPub00001",
  ]);
});

test("Mac claims and acknowledges three tasks, all 34 boards are publicly readable", async t => {
  const home = mkdtempSync(join(tmpdir(), "hotlens-runtime-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const mf = await runtime(t);
  const worker = await mf.getWorker();
  const slot = { scheduledTime: Date.parse("2026-12-09T00:00:00Z"), cron: "0 0 * * *" };
  assert.equal((await worker.scheduled(slot)).outcome, "ok");
  const acked = [];
  const result = await runConsumer({
    home, env: { ...bindings, HOTLENS_INGEST_URL: base }, argv: ["--once"],
    fetchImpl: (url, init) => mf.dispatchFetch(url, init),
    execImpl: (_, args, opts) => {
      const hashid = opts.env.HOTLENS_TARGET;
      const items = Array.from({length: 5}, (_, i) => ({
        rank: i + 1, title: "local rebang", url: "https://example.org/" + i,
      }));
      writeFileSync(join(home, "consumer/consumer-latest.json"), JSON.stringify({boards: [{hashid, items}]}));
    },
    onAck: item => acked.push(item.status),
  });
  assert.equal(result.exitCode, 0, result.logs.join("\n"));
  assert.deepEqual(acked, ["succeeded", "succeeded", "succeeded"]);
  const {boards} = JSON.parse(readFileSync("registry/boards.json", "utf8"));
  assert.equal(boards.length, 34);
  for (const {hashid, source} of boards) {
    const response = await mf.dispatchFetch(base + "/v1/boards/" + hashid);
    assert.equal(response.status, 200, hashid);
    const {data, generated_at} = await response.json();
    assert.ok(Number.isFinite(Date.parse(generated_at)), hashid + " needs a valid data timestamp");
    assert.equal(data.hashid, hashid);
    assert.equal(data.items[0].title, source === "rebang" ? "local rebang" : "local watch");
  }
});

test("simultaneous duplicate slots cannot spend twice or leave paid failures in the Mac queue", async t => {
  let calls = 0;
  const mf = await runtime(t, req => {
    calls++;
    return !req.url.endsWith("/KqndgxeLl9");
  });
  const worker = await mf.getWorker();
  const slot = { scheduledTime: Date.parse("2026-12-09T00:00:00Z"), cron: "0 0 * * *" };
  const events = await Promise.all([worker.scheduled(slot), worker.scheduled(slot)]);
  assert.deepEqual(events.map(r => r.outcome), ["ok", "ok"]);
  assert.equal(calls, 31);
  const res = await mf.dispatchFetch(base + "/internal/tasks/2026-12-09-0800:watch:KqndgxeLl9", {
    headers: {authorization: "Bearer local-poll"},
  });
  assert.equal((await res.json()).task.status, "failed");
});
