import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";

const board = {
  hashid: "KqndgxeLl9",
  name: "微博",
  display: "热搜榜",
  domain: "s.weibo.com",
  group: "news",
  groups: ["news"],
  source_fetched_at: "2026-12-03T01:00:00.000Z",
  last_success_at: "2026-12-03T01:00:00.000Z",
  last_attempt_at: "2026-12-03T01:00:00.000Z",
  degraded: false,
  stale: false,
  items: [{ rank: 1, title: "Known good", url: "https://example.com/1" }],
};

function r2(fixtures: Record<string, unknown>, writes: Array<{ key: string; value: unknown }> = []) {
  return {
    async get(key: string) {
      if (!(key in fixtures)) return null;
      const snapshot = structuredClone(fixtures[key]);
      return { etag: JSON.stringify(snapshot), json: async () => snapshot };
    },
    async list({ prefix }: { prefix: string; cursor?: string; limit?: number }) {
      const objects = Object.entries(fixtures)
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => ({
          key,
          uploaded: (value as any)?.received_at ?? (value as any)?.generated_at ?? "1970-01-01T00:00:00.000Z",
        }));
      return { objects, truncated: false };
    },
    async put(key: string, value: string, options?: {
      onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string };
    }) {
      const condition = options?.onlyIf;
      if (condition?.etagMatches && condition.etagMatches !== JSON.stringify(fixtures[key])) return null;
      if (condition?.etagDoesNotMatch === "*" && key in fixtures) return null;
      const parsed = JSON.parse(value);
      fixtures[key] = parsed;
      writes.push({ key, value: parsed });
      return { etag: value };
    },
  };
}

function blockedKv() {
  return {
    async get(): Promise<never> { throw new Error("KV temporarily blocked"); },
    async put(): Promise<never> { throw new Error("KV temporarily blocked"); },
  };
}

let workerInstance = 0;
async function loadWorker(): Promise<any> {
  workerInstance += 1;
  return (await import(`../worker/src/index.ts?test=${workerInstance}`)).default;
}

function signedWebhookRequest(raw = JSON.stringify(board), deliveryId = "delivery-1"): Request {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", "webhook-secret").update(`${timestamp}.${deliveryId}.${raw}`).digest("hex");
  return new Request("https://api.hotlens.ai/webhook/tophub", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-hotlens-timestamp": timestamp,
      "x-hotlens-delivery-id": deliveryId,
      "x-hotlens-signature": signature,
    },
    body: raw,
  });
}

function pushedBoard(hashid: string, name: string, receivedAt: string, title: string) {
  return {
    hashid,
    name,
    display: "热榜",
    domain: "example.com",
    category: "news",
    groups: ["news"],
    received_at: receivedAt,
    delivery_id: `delivery-${title}`,
    content_hash: `hash-${title}`,
    items: [{ rank: 1, title, url: "https://example.com/news", extra: "", thumbnail: "", description: "" }],
  };
}

test("single-board reads choose the freshest source independently", async () => {
  const worker = await loadWorker();
  const newerSnapshot = {
    ...board,
    source_fetched_at: "2026-12-03T02:00:00.000Z",
    last_success_at: "2026-12-03T02:00:00.000Z",
    last_attempt_at: "2026-12-03T02:00:00.000Z",
    items: [{ rank: 1, title: "Newer snapshot", url: "https://example.com/1", extra: "", thumbnail: "", description: "" }],
  };
  const olderBaiduSnapshot = {
    ...newerSnapshot,
    hashid: "Jb0vmloB1G",
    name: "百度",
    source_fetched_at: "2026-12-03T01:00:00.000Z",
    items: [{ rank: 1, title: "Older snapshot", url: "https://example.com/2", extra: "", thumbnail: "", description: "" }],
  };
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: r2({
      "v2/sources/watch/current.json": {
        category: "watch", shard: 0, generated_at: "2026-12-03T03:00:00.000Z", boards: [newerSnapshot, olderBaiduSnapshot],
      },
      "v2/webhook/boards/KqndgxeLl9/current.json": pushedBoard("KqndgxeLl9", "微博", "2026-12-03T01:00:00.000Z", "Older webhook"),
      "v2/webhook/boards/Jb0vmloB1G/current.json": pushedBoard("Jb0vmloB1G", "百度", "2026-12-03T03:00:00.000Z", "Newer webhook"),
    }),
  };
  const context = { waitUntil() {} };

  const snapshotResponse = await worker.fetch(new Request("https://api.hotlens.ai/v1/boards/KqndgxeLl9"), env, context);
  const snapshotBody = await snapshotResponse.json();
  assert.equal(snapshotBody.source, "snapshot");
  assert.equal(snapshotBody.data.items[0].title, "Newer snapshot");
  assert.equal(snapshotBody.data.source_fetched_at, "2026-12-03T02:00:00.000Z");

  const webhookResponse = await worker.fetch(new Request("https://api.hotlens.ai/v1/boards/Jb0vmloB1G"), env, context);
  const webhookBody = await webhookResponse.json();
  assert.equal(webhookBody.source, "webhook");
  assert.equal(webhookBody.data.items[0].title, "Newer webhook");
  assert.equal(webhookBody.data.source_fetched_at, "2026-12-03T03:00:00.000Z");
});

test("future timestamps never win source arbitration", async () => {
  const worker = await loadWorker();
  const validWeiboSnapshot = {
    ...board,
    source_fetched_at: "2026-12-03T02:00:00.000Z",
    items: [{ rank: 1, title: "Valid snapshot", url: "https://example.com/1", extra: "", thumbnail: "", description: "" }],
  };
  const futureBaiduSnapshot = {
    ...validWeiboSnapshot,
    hashid: "Jb0vmloB1G",
    name: "百度",
    source_fetched_at: "2999-01-01T00:00:00.000Z",
    items: [{ rank: 1, title: "Future snapshot", url: "https://example.com/2", extra: "", thumbnail: "", description: "" }],
  };
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: r2({
      "v2/sources/watch/current.json": {
        category: "watch", shard: 0, generated_at: "2026-12-03T03:00:00.000Z", boards: [validWeiboSnapshot, futureBaiduSnapshot],
      },
      "v2/webhook/boards/KqndgxeLl9/current.json": pushedBoard("KqndgxeLl9", "微博", "2999-01-01T00:00:00.000Z", "Future webhook"),
      "v2/webhook/boards/Jb0vmloB1G/current.json": pushedBoard("Jb0vmloB1G", "百度", "2026-12-03T03:00:00.000Z", "Valid webhook"),
    }),
  };
  const context = { waitUntil() {} };
  const weiboResponse = await worker.fetch(new Request("https://api.hotlens.ai/v1/boards/KqndgxeLl9"), env, context);
  const weibo = await weiboResponse.json();
  assert.equal(weibo.source, "snapshot");
  assert.equal(weibo.data.items[0].title, "Valid snapshot");

  const baiduResponse = await worker.fetch(new Request("https://api.hotlens.ai/v1/boards/Jb0vmloB1G"), env, context);
  const baidu = await baiduResponse.json();
  assert.equal(baidu.source, "webhook");
  assert.equal(baidu.data.items[0].title, "Valid webhook");
});

test("category reads choose the freshest source independently for every board", async () => {
  const worker = await loadWorker();
  const newerSnapshot = {
    ...board,
    source_fetched_at: "2026-12-03T02:00:00.000Z",
    items: [{ rank: 1, title: "Newer snapshot", url: "https://example.com/1", extra: "", thumbnail: "", description: "" }],
  };
  const olderBaiduSnapshot = {
    ...newerSnapshot,
    hashid: "Jb0vmloB1G",
    name: "百度",
    source_fetched_at: "2026-12-03T01:00:00.000Z",
    items: [{ rank: 1, title: "Older snapshot", url: "https://example.com/2", extra: "", thumbnail: "", description: "" }],
  };
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: r2({
      "v2/sources/watch/current.json": {
        category: "watch", shard: 0, generated_at: "2026-12-03T03:00:00.000Z", boards: [newerSnapshot, olderBaiduSnapshot],
      },
      "v2/sources/rebang/current.json": { category: "rebang", shard: 0, generated_at: "2026-12-03T03:00:00.000Z", boards: [] },
      "v2/webhook/boards/KqndgxeLl9/current.json": pushedBoard("KqndgxeLl9", "微博", "2026-12-03T01:00:00.000Z", "Older webhook"),
      "v2/webhook/boards/Jb0vmloB1G/current.json": pushedBoard("Jb0vmloB1G", "百度", "2026-12-03T03:00:00.000Z", "Newer webhook"),
    }),
  };
  const response = await worker.fetch(
    new Request("https://api.hotlens.ai/v1/snapshot/news?boards=50"),
    env,
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  const weibo = body.data.boards.find((candidate: any) => candidate.hashid === "KqndgxeLl9");
  const baidu = body.data.boards.find((candidate: any) => candidate.hashid === "Jb0vmloB1G");
  assert.equal(weibo.items[0].title, "Newer snapshot");
  assert.equal(baidu.items[0].title, "Newer webhook");
  assert.equal(weibo.source, "snapshot");
  assert.equal(baidu.source, "webhook");
  assert.equal(weibo.source_fetched_at, "2026-12-03T02:00:00.000Z");
  assert.equal(baidu.source_fetched_at, "2026-12-03T03:00:00.000Z");
});

test("category reads survive a total KV outage when R2 has current shards", async () => {
  const worker = await loadWorker();
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: r2({
      "v2/sources/watch/current.json": {
        schema_version: "2.0",
        category: "watch",
        shard: 0,
        generated_at: "2026-12-03T01:00:05.000Z",
        boards: [board],
      },
      "v2/sources/rebang/current.json": {
        schema_version: "2.0",
        category: "rebang",
        shard: 0,
        generated_at: "2026-12-03T01:00:06.000Z",
        boards: [],
      },
    }),
  };
  const response = await worker.fetch(
    new Request("https://api.hotlens.ai/v1/snapshot/news"),
    env,
    { waitUntil() {} },
  ).catch(() => null);

  assert.ok(response, "Worker must not reject when KV is blocked and R2 is healthy");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data.boards[0].source_fetched_at, "2026-12-03T01:00:00.000Z");
  assert.equal(body.data.boards[0].items[0].title, "Known good");
});

test("category snapshots derive time from data instead of inventing the current time", async () => {
  const worker = await loadWorker();
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: r2({
      "v2/sources/watch/current.json": {
        category: "watch", shard: 0, generated_at: "not-a-date", boards: [board],
      },
      "v2/sources/rebang/current.json": {
        category: "rebang", shard: 0, generated_at: "", boards: [],
      },
    }),
  };
  const response = await worker.fetch(
    new Request("https://api.hotlens.ai/v1/snapshot/news"),
    env,
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data.generated_at, "2026-12-03T01:00:00.000Z");
});

test("readiness checks actual snapshot storage rather than Worker liveness", async () => {
  const worker = await loadWorker();
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: r2({
      "v2/sources/watch/current.json": {
        category: "watch", shard: 0, generated_at: "2026-12-03T01:00:05.000Z", boards: [board],
      },
      "v2/sources/rebang/current.json": {
        category: "rebang", shard: 0, generated_at: "2026-12-03T01:00:06.000Z", boards: [],
      },
    }),
  };
  const response = await worker.fetch(
    new Request("https://api.hotlens.ai/health/ready"),
    env,
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data.status, "ok");
  assert.equal(body.data.sources.watch.boards, 1);
});

test("authenticated ingest writes the immutable snapshot before current", async () => {
  const worker = await loadWorker();
  const writes: Array<{ key: string; value: unknown }> = [];
  const fixtures: Record<string, unknown> = {};
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: r2(fixtures, writes),
    HOTLENS_INGEST_SECRET: "ingest-secret",
  };
  const payload = {
    schema_version: "2.0",
    category: "watch",
    shard: 0,
    run_id: "run-1",
    attempted_at: "2026-12-03T01:00:00.000Z",
    generated_at: "2026-12-03T01:00:05.000Z",
    counts: { attempted: 1, succeeded: 1, served: 1, degraded: 0 },
    boards: [board],
  };
  const response = await worker.fetch(
    new Request("https://api.hotlens.ai/admin/snapshot/watch", {
      method: "POST",
      headers: { authorization: "Bearer ingest-secret", "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
    env,
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.stored, true);
  assert.deepEqual(writes.map((write) => write.key), [
    "v2/snapshots/watch/run-1.json",
    "v2/sources/watch/current.json",
  ]);
});

function postWatch(payload: unknown) {
  return new Request("https://api.hotlens.ai/admin/snapshot/watch", {
    method: "POST",
    headers: { authorization: "Bearer ingest-secret", "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

const watchPayload = {
  schema_version: "2.0", category: "watch", shard: 0, run_id: "local-1",
  attempted_at: board.last_attempt_at, generated_at: "2026-12-03T01:00:05.000Z",
  counts: { attempted: 1, succeeded: 1, served: 1, degraded: 0 },
  boards: [board],
};

test("legacy ingest merges a racing cloud update and keeps its newer board and time", async () => {
  const worker = await loadWorker();
  const fixtures: Record<string, unknown> = {};
  const bucket = r2(fixtures);
  const env = { SNAPSHOTS: bucket, HOTLENS_INGEST_SECRET: "ingest-secret" };
  const current = "v2/sources/watch/current.json";
  const newer = {
    ...board, source_fetched_at: "2026-12-03T02:00:00.000Z",
    items: [{ title: "cloud", url: "https://example.com/cloud" }],
  };
  const put = bucket.put;
  let raced = false;
  bucket.put = async (key, value, options) => {
    if (!raced && key === current) {
      raced = true;
      await put(key, JSON.stringify({ boards: [newer], generated_at: newer.source_fetched_at }));
    }
    return put(key, value, options);
  };
  const second = { ...board, hashid: "Jb0vmloB1G" };
  const payload = { ...watchPayload, boards: [board, second], counts: { attempted: 2, succeeded: 2, served: 2, degraded: 0 } };
  const res = await worker.fetch(postWatch(payload), env, { waitUntil() {} });
  assert.equal(res.status, 200);
  const merged = fixtures[current] as typeof payload;
  assert.equal(merged.boards.length, 2);
  assert.deepEqual(merged.boards.find((b) => b.hashid === board.hashid), newer);
  assert.equal(merged.generated_at, newer.source_fetched_at);
  assert.deepEqual(merged.counts, payload.counts);
  assert.deepEqual(fixtures["v2/snapshots/watch/local-1.json"], payload);
});

test("daily webhook stats are rebuilt from immutable R2 deliveries", async t => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-09T23:59:59Z"));
  const worker = await loadWorker();
  const writes: Array<{ key: string; value: unknown }> = [];
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: r2({
      "v2/webhook/deliveries/content-a.json": pushedBoard("KqndgxeLl9", "微博", "2026-12-03T01:00:00.000Z", "A"),
      "v2/webhook/deliveries/content-b.json": pushedBoard("KqndgxeLl9", "微博", "2026-12-03T03:00:00.000Z", "B"),
      "v2/webhook/deliveries/content-c.json": pushedBoard("Jb0vmloB1G", "百度", "2026-12-03T02:00:00.000Z", "C"),
      "v2/webhook/deliveries/content-old.json": pushedBoard("KqndgxeLl9", "微博", "2026-12-02T23:00:00.000Z", "Old"),
    }, writes),
    HOTLENS_INGEST_SECRET: "ingest-secret",
  };
  const context = { waitUntil() {} };
  const unauthorized = await worker.fetch(
    new Request("https://api.hotlens.ai/admin/webhook-stats/rebuild?date=2026-12-03", { method: "POST" }),
    env,
    context,
  );
  assert.equal(unauthorized.status, 401);

  const preMigration = await worker.fetch(
    new Request("https://api.hotlens.ai/admin/webhook-stats/rebuild?date=2026-12-02", {
      method: "POST",
      headers: { authorization: "Bearer ingest-secret" },
    }),
    env,
    context,
  );
  assert.equal(preMigration.status, 400);

  const rebuild = await worker.fetch(
    new Request("https://api.hotlens.ai/admin/webhook-stats/rebuild?date=2026-12-03", {
      method: "POST",
      headers: { authorization: "Bearer ingest-secret" },
    }),
    env,
    context,
  );
  assert.equal(rebuild.status, 200);
  const rebuilt = await rebuild.json();
  assert.equal(rebuilt.stored, true);
  assert.equal(rebuilt.total, 3);
  assert.equal(rebuilt.distinct_boards, 2);
  assert.ok(writes.some(write => write.key === "v2/webhook/stats/2026-12-03.json"));

  const statsResponse = await worker.fetch(new Request("https://api.hotlens.ai/wh/stats?date=2026-12-03"), env, context);
  assert.equal(statsResponse.status, 200);
  const stats = await statsResponse.json();
  assert.equal(stats.storage, "r2-daily-aggregate");
  assert.equal(stats.live, false);
  assert.equal(stats.total, 3);
  assert.equal(stats.distinct_boards, 2);
  assert.equal(stats.cost_yuan, 0.03);
  assert.equal(stats.boards[0].hashid, "KqndgxeLl9");
  assert.equal(stats.boards[0].hits, 2);
  assert.equal(stats.boards[0].last, "2026-12-03T03:00:00.000Z");
  assert.ok(Number.isFinite(Date.parse(stats.generated_at)));
});

test("legacy KV webhook stats are explicitly marked as historical", async () => {
  const worker = await loadWorker();
  const legacy = {
    date: "2026-12-02",
    total: 7,
    boards: { KqndgxeLl9: { name: "微博", hits: 7, last: "2026-12-02T03:00:00.000Z" } },
  };
  const env = {
    BRIEFS: {
      get: async (key: string) => key === "wh:stats:2026-12-02" ? legacy : null,
    },
    SNAPSHOTS: r2({
      // An empty post-migration backfill must never hide real pre-migration KV.
      "v2/webhook/stats/2026-12-02.json": {
        date: "2026-12-02",
        total: 0,
        boards: {},
        generated_at: "2026-12-03T00:00:00.000Z",
      },
    }),
  };
  const response = await worker.fetch(
    new Request("https://api.hotlens.ai/wh/stats?date=2026-12-02"),
    env,
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.total, 7);
  assert.equal(body.storage, "legacy-kv");
  assert.equal(body.live, false);
  assert.match(body.note, /historical|not updated/i);
});

test("all directory endpoints expose the same registry even during storage failure", async () => {
  const worker = await loadWorker();
  const env = { BRIEFS: blockedKv() };
  const context = { waitUntil() {} };

  const categoriesResponse = await worker.fetch(new Request("https://api.hotlens.ai/v1/categories"), env, context).catch(() => null);
  assert.ok(categoriesResponse, "categories must not depend on snapshot storage");
  assert.equal(categoriesResponse.status, 200);
  const categories = await categoriesResponse.json();
  assert.equal(categories.total, 34);

  const catalogueResponse = await worker.fetch(new Request("https://api.hotlens.ai/v1/catalogue"), env, context);
  assert.equal(catalogueResponse.status, 200);
  const catalogue = await catalogueResponse.json();
  assert.equal(catalogue.data.length, 34);
  assert.ok(catalogue.data.some((entry: any) => entry.hashid === "Jb0vmloB1G"));

  const nodesResponse = await worker.fetch(new Request("https://api.hotlens.ai/nodes?p=1"), env, context);
  const nodes = await nodesResponse.json();
  assert.equal(nodes.error, false);
  assert.equal(nodes.total, 34);
  assert.equal(nodes.data.length, 34);
  assert.equal(nodes.pages, 1);
});

test("single-board reads use registry and R2 without the legacy KV index", async () => {
  const worker = await loadWorker();
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: r2({
      "v2/sources/watch/current.json": { category: "watch", shard: 0, generated_at: "2026-12-03T01:00:05.000Z", boards: [board] },
      "v2/sources/rebang/current.json": { category: "rebang", shard: 0, generated_at: "2026-12-03T01:00:06.000Z", boards: [] },
    }),
  };
  const response = await worker.fetch(
    new Request("https://api.hotlens.ai/v1/boards/KqndgxeLl9"),
    env,
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data.hashid, "KqndgxeLl9");
  assert.equal(body.data.source_fetched_at, "2026-12-03T01:00:00.000Z");
  assert.equal(body.data.items[0].title, "Known good");
});

test("category snapshots retain registered unavailable boards in counts and errors", async () => {
  const worker = await loadWorker();
  const failedBaidu = {
    hashid: "Jb0vmloB1G", name: "百度", display: "实时热点", domain: "baidu.com",
    group: "news", groups: ["news"], items: [], error: "upstream 503", degraded: true,
  };
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: r2({
      "v2/sources/watch/current.json": { category: "watch", shard: 0, generated_at: "2026-12-03T01:00:05.000Z", boards: [board, failedBaidu] },
      "v2/sources/rebang/current.json": { category: "rebang", shard: 0, generated_at: "2026-12-03T01:00:06.000Z", boards: [] },
    }),
  };
  const response = await worker.fetch(
    new Request("https://api.hotlens.ai/v1/snapshot/news?boards=10"),
    env,
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data.attempted, 6);
  assert.equal(body.data.served, 1);
  assert.equal(body.data.unavailable, 5);
  const baidu = body.data.boards.find((entry: any) => entry.hashid === "Jb0vmloB1G");
  assert.equal(baidu.availability.status, "unavailable");
  assert.equal(baidu.error, "upstream 503");
});

test("webhook rejects unsigned writes before touching storage", async () => {
  const worker = await loadWorker();
  const writes: Array<{ key: string; value: unknown }> = [];
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: r2({}, writes),
    HOTLENS_WEBHOOK_SECRET: "webhook-secret",
  };
  const response = await worker.fetch(
    new Request("https://api.hotlens.ai/webhook/tophub", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(board),
    }),
    env,
    { waitUntil() {} },
  );
  assert.equal(response.status, 401);
  assert.equal(writes.length, 0);
});

test("upstream-compatible URL secret authenticates durable writes without HMAC headers", async () => {
  const worker = await loadWorker();
  const writes: Array<{ key: string; value: unknown }> = [];
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: r2({}, writes),
    HOTLENS_WEBHOOK_URL_SECRET: "high-entropy-url-secret",
  };
  const authorized = await worker.fetch(
    new Request("https://api.hotlens.ai/webhook/tophub?key=high-entropy-url-secret", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(board),
    }),
    env,
    { waitUntil() {} },
  );
  assert.equal(authorized.status, 200);
  assert.equal((await authorized.json()).stored, true);
  assert.match(writes[0]?.key ?? "", /^v2\/webhook\/deliveries\/content-[a-f0-9]{64}\.json$/);
  assert.equal(writes[1]?.key, "v2/webhook/boards/KqndgxeLl9/current.json");

  const denied = await worker.fetch(
    new Request("https://api.hotlens.ai/webhook/tophub?key=wrong", { method: "POST", body: JSON.stringify(board) }),
    env,
    { waitUntil() {} },
  );
  assert.equal(denied.status, 401);
  assert.equal(writes.length, 2);
});

test("unregistered upstream boards are acknowledged without storage or paid retries", async () => {
  const worker = await loadWorker();
  const writes: Array<{ key: string; value: unknown }> = [];
  const response = await worker.fetch(
    new Request("https://api.hotlens.ai/webhook/tophub?key=high-entropy-url-secret", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...board, hashid: "YKd6zrqdaP" }),
    }),
    {
      BRIEFS: blockedKv(),
      SNAPSHOTS: r2({}, writes),
      HOTLENS_WEBHOOK_URL_SECRET: "high-entropy-url-secret",
    },
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.stored, false);
  assert.equal(body.ignored, true);
  assert.equal(body.reason, "unregistered");
  assert.equal(writes.length, 0);
});

test("signed webhook persists delivery and current board before confirming storage", async () => {
  const worker = await loadWorker();
  const writes: Array<{ key: string; value: unknown }> = [];
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: r2({}, writes),
    HOTLENS_WEBHOOK_SECRET: "webhook-secret",
  };
  const response = await worker.fetch(
    signedWebhookRequest(),
    env,
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.stored, true);
  assert.deepEqual(writes.map((write) => write.key), [
    "v2/webhook/deliveries/delivery-1.json",
    "v2/webhook/boards/KqndgxeLl9/current.json",
  ]);
});

test("storage exceptions become an explicit 503 instead of an unhandled Worker error", async () => {
  const worker = await loadWorker();
  const response = await worker.fetch(
    new Request("https://api.hotlens.ai/v1/snapshot/news"),
    { BRIEFS: blockedKv() },
    { waitUntil() {} },
  ).catch(() => null);
  assert.ok(response, "the Worker must return a response");
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.error, true);
  assert.equal(body.code, "STORAGE_UNAVAILABLE");
});

test("compatible node responses never replace invalid data time with now", async () => {
  const worker = await loadWorker();
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: r2({
      "v2/sources/watch/current.json": { category: "watch", shard: 0, generated_at: "invalid", boards: [board] },
      "v2/sources/rebang/current.json": { category: "rebang", shard: 0, generated_at: "invalid", boards: [] },
    }),
  };
  const response = await worker.fetch(
    new Request("https://api.hotlens.ai/nodes/KqndgxeLl9"),
    env,
    { waitUntil() {} },
  );
  const body = await response.json();
  assert.equal(body.error, false, JSON.stringify(body));
  assert.equal(body.generated_at, "2026-12-03T01:00:00.000Z");
  assert.equal(body.data.latest_update_timestamp, Date.parse(board.source_fetched_at) / 1000);
});

test("webhook delivery ids are idempotent and do not rewrite current", async () => {
  const worker = await loadWorker();
  const writes: Array<{ key: string; value: unknown }> = [];
  const response = await worker.fetch(
    signedWebhookRequest(),
    {
      BRIEFS: blockedKv(),
      SNAPSHOTS: r2({ "v2/webhook/deliveries/delivery-1.json": { stored: true } }, writes),
      HOTLENS_WEBHOOK_SECRET: "webhook-secret",
    },
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.stored, true);
  assert.equal(body.duplicate, true);
  assert.equal(writes.length, 0);
});

test("webhook reports stored false when durable R2 writes fail", async () => {
  const worker = await loadWorker();
  const response = await worker.fetch(
    signedWebhookRequest(),
    {
      BRIEFS: blockedKv(),
      SNAPSHOTS: {
        async get() { return null; },
        async put() { throw new Error("R2 temporarily blocked"); },
      },
      HOTLENS_WEBHOOK_SECRET: "webhook-secret",
    },
    { waitUntil() {} },
  );
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.stored, false);
  assert.match(body.msg, /R2 temporarily blocked/);
});

const richItem = {
  rank: 1,
  title: "真实标题",
  url: "https://example.com/story",
  published_at: "2026-12-03T01:00:00.000Z",
  duration_sec: 60,
  interactions: { views: "1131万", likes: "3.6万", comments: "3527", saves: "3763" },
};

test("single-board snapshot passes optional context fields through untouched", async () => {
  const worker = await loadWorker();
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: r2({
      "v2/sources/watch/current.json": {
        category: "watch",
        shard: 0,
        generated_at: "2026-12-03T03:00:00.000Z",
        boards: [{ ...board, source_fetched_at: "2026-12-03T01:00:00.000Z", items: [richItem] }],
      },
      "v2/sources/rebang/current.json": { category: "rebang", shard: 0, generated_at: "2026-12-03T03:00:00.000Z", boards: [] },
    }),
  };
  const response = await worker.fetch(
    new Request("https://api.hotlens.ai/v1/boards/KqndgxeLl9"),
    env,
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.data.items[0], richItem);
});

test("operator purge uses its own secret and deletes durable webhook current", async () => {
  const worker = await loadWorker();
  const deleted: string[] = [];
  const env = {
    BRIEFS: blockedKv(),
    SNAPSHOTS: {
      async get() { return null; },
      async put() { throw new Error("unexpected put"); },
      async delete(key: string) { deleted.push(key); },
    },
    HOTLENS_PURGE_SECRET: "purge-secret",
  };
  const unauthorized = await worker.fetch(
    new Request("https://api.hotlens.ai/webhook/tophub?purge=KqndgxeLl9", { method: "POST" }),
    env,
    { waitUntil() {} },
  );
  assert.equal(unauthorized.status, 401);
  assert.equal(deleted.length, 0);

  const response = await worker.fetch(
    new Request("https://api.hotlens.ai/webhook/tophub?purge=KqndgxeLl9", {
      method: "POST",
      headers: { "x-purge-key": "purge-secret" },
    }),
    env,
    { waitUntil() {} },
  );
  assert.equal(response.status, 200);
  assert.deepEqual(deleted, ["v2/webhook/boards/KqndgxeLl9/current.json"]);
});

test("legacy failure preserves the last good items and records a newer failed attempt", async () => {
  const worker = await loadWorker();
  const current = "v2/sources/watch/current.json";
  const fixtures: Record<string, unknown> = { [current]: watchPayload };
  const env = { SNAPSHOTS: r2(fixtures), HOTLENS_INGEST_SECRET: "ingest-secret" };
  const attempted = "2026-12-03T02:00:00.000Z";
  const payload = {
    ...watchPayload,
    run_id: "local-2",
    attempted_at: attempted,
    generated_at: attempted,
    counts: { attempted: 4, succeeded: 3, served: 3, degraded: 1 },
    boards: [
      { ...board, items: [], source_fetched_at: null, last_attempt_at: attempted, degraded: true, last_error: "offline" },
      ...["Jb0vmloB1G", "mproPpoq6O", "Q1Vd5Ko85R"].map(hashid => ({ ...board, hashid })),
    ],
  };
  const res = await worker.fetch(postWatch(payload), env, { waitUntil() {} });
  assert.equal(res.status, 200);
  const merged = fixtures[current] as typeof payload;
  const saved = merged.boards.find((b) => b.hashid === board.hashid)!;
  assert.deepEqual(saved.items, board.items);
  assert.equal(saved.source_fetched_at, board.source_fetched_at);
  assert.equal(saved.degraded, true);
  assert.equal(saved.last_attempt_at, attempted);
  assert.deepEqual(merged.counts, { attempted: 4, succeeded: 3, served: 4, degraded: 1 });
});

test("legacy ingest retries an interrupted publication but cannot reuse run_id with other data", async () => {
  const worker = await loadWorker();
  const history = "v2/snapshots/watch/local-1.json";
  const current = "v2/sources/watch/current.json";
  const fixtures: Record<string, unknown> = { [history]: watchPayload };
  const env = { SNAPSHOTS: r2(fixtures), HOTLENS_INGEST_SECRET: "ingest-secret" };
  const retry = await worker.fetch(postWatch(watchPayload), env, { waitUntil() {} });
  assert.equal(retry.status, 200);
  assert.deepEqual(fixtures[current], watchPayload);
  const other = { ...watchPayload, boards: [{ ...board, hashid: "Jb0vmloB1G" }] };
  const collision = await worker.fetch(postWatch(other), env, { waitUntil() {} });
  assert.equal(collision.status, 409);
  assert.deepEqual(fixtures[history], watchPayload);
  assert.deepEqual(fixtures[current], watchPayload);
});

test("brief citations retain source evidence independently of generated English and snapshot fallback", async t => {
  const { parseServiceBoard } = await import("../src/archive/fromService.js");
  const { briefBoard } = await import("../src/brief/enrich.js");
  const { flattenBrief } = await import("../src/brief/store.js");
  const worker = await loadWorker();
  const date = "2026-12-03";
  const generated_at = date + "T01:10:00Z";
  const time = date + "T00:00:01Z";
  const raw = [{ rank: 1, title: "原题", url: "https://example.com/1" }];
  const input = [time, null].flatMap(source_fetched_at =>
    parseServiceBoard("weibo", { generated_at, data: { source_fetched_at, items: raw } }));
  const content = JSON.stringify({ items: [2, 1].map(i => ({ i, en: "Headline", gloss: "Context" })) });
  t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [{ message: { content } }] }));
  const model = "test";
  const brief = await briefBoard("weibo", "Weibo", input, date, { model, baseUrl: "https://example.invalid", apiKey: "mock" });
  const day = { date, generated_at, model, boards: [brief] };
  const legacy = { ...brief.items[0], source_fetched_at: undefined };
  brief.items.push(legacy);
  const env = { BRIEFS: { get: async () => day } };
  const response = await worker.fetch(new Request("https://api.hotlens.ai/brief/" + date), env, { waitUntil() {} });
  const items = (await response.json()).boards[0].items;
  for (const rows of [items, flattenBrief(day)]) {
    assert.equal(rows[0].title, "原题");
    assert.deepEqual(rows.map((row: any) => row.source_fetched_at), [time, null, null]);
  }
});

test("missing webhook stats never imply zero deliveries or an empty invoice", async t => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-16T01:00:00Z"));
  const worker = await loadWorker();
  const get = (date: string, store: unknown, kv: unknown = blockedKv()) => worker.fetch(
    new Request("https://api.hotlens.ai/wh/stats?date=" + date),
    { SNAPSHOTS: store, BRIEFS: kv }, { waitUntil() {} },
  );
  const date = "2026-12-16";
  const key = "v2/webhook/stats/" + date + ".json";
  for (const [response, code] of [
    [await get(date, r2({})), 404],
    [await get(date, blockedKv()), 503],
    [await get(date, undefined), 503],
    [await get(date, r2({ [key]: { date, total: 0 } })), 503],
    [await get("2026-12-02", r2({}), { get: async () => null }), 404],
    [await get("2026-12-02", r2({})), 503],
    [await get("2026-12-17", r2({})), 400],
    [await get("2026-11-31", r2({})), 400],
  ]) {
    assert.equal(response.status, code);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.equal(body.total, null);
    assert.equal(body.cost_yuan, null);
  }
  const empty = await get(date, r2({ [key]: { date, total: 0, boards: {}, generated_at: date + "T00:30:00Z" } }));
  assert.equal(empty.status, 200);
  const saved = await empty.json();
  assert.equal(saved.total, 0);
  assert.equal(saved.cost_yuan, 0);
  assert.match(saved.note, /estimate/i);
});

test("webhook rebuild cannot overwrite history outside retention or after lost deliveries", async t => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-16T01:00:00Z"));
  const worker = await loadWorker();
  const writes: Array<{ key: string; value: unknown }> = [];
  const store = r2({ "v2/webhook/stats/2026-12-15.json": {
    date: "2026-12-15", total: 1, boards: { abc: { hits: 1 } }, generated_at: "2026-12-15T23:00:00Z",
  } }, writes);
  for (const [date, status] of [["2026-12-09", 400], ["2026-12-17", 400], ["2026-12-15", 409]]) {
    const response = await worker.fetch(new Request("https://api.hotlens.ai/admin/webhook-stats/rebuild?date=" + date,
      { method: "POST", headers: { authorization: "Bearer test" } }),
      { SNAPSHOTS: store, HOTLENS_INGEST_SECRET: "test" }, { waitUntil() {} });
    assert.equal(response.status, status);
  }
  assert.equal(writes.length, 0);
});

test("ledger rebuild allows a repeated complete scan but rejects partial scans and write races", async t => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-16T01:00:00Z"));
  const worker = await loadWorker();
  const key = "v2/webhook/deliveries/item.json";
  const store = r2({ [key]: pushedBoard("KqndgxeLl9", "微博", "2026-12-15T02:00:00Z", "A") });
  const run = (snapshots: unknown) => worker.fetch(
    new Request("https://api.hotlens.ai/admin/webhook-stats/rebuild?date=2026-12-15", {
      method: "POST", headers: { authorization: "Bearer test" },
    }), { SNAPSHOTS: snapshots, HOTLENS_INGEST_SECRET: "test" }, { waitUntil() {} },
  );
  assert.equal((await run(store)).status, 200);
  assert.equal((await run(store)).status, 200);
  assert.equal((await run({ ...store, get: async (k: string) => k === key ? null : store.get(k) })).status, 503);
  assert.equal((await run({ ...store, put: async () => null })).status, 409);
  const result = await store.get("v2/webhook/stats/2026-12-15.json");
  assert.equal((await result!.json() as { total: number }).total, 1);
});

test("latest and dated API link to the same individual story as a browser citation", async t => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-10T03:00:00Z"));
  const worker = await loadWorker();
  const title = "星光大赏阵容";
  const url = "https://s.weibo.com/weibo?q=" + encodeURIComponent(title);
  const item = { rank: 11, title: "  " + title, title_en: "Updated translation", url };
  const day = { date: "2026-12-10", boards: [{ platform: "weibo", items: [item, { ...item, title: "另一条" }] }] };
  const read = async (suffix: string) => {
    const r = await worker.fetch(new Request("https://api.hotlens.ai/brief" + suffix),
      { BRIEFS: { get: async () => day } }, { waitUntil() {} });
    return (await r.json()).boards[0].items;
  };
  for (const suffix of ["", "/2026-12-10"]) {
    const [first, second] = await read(suffix);
    assert.equal(first.url, url);
    assert.equal(first.story_url, "https://hotlens.ai/?brief=2026-12-10&board=weibo&story=19hj3vukir47r#story");
    assert.equal(first.story_json_url, "https://api.hotlens.ai/brief/2026-12-10/weibo/19hj3vukir47r");
    assert.notEqual(first.story_url, second.story_url);
    assert.notEqual(first.story_json_url, second.story_json_url);
  }
  day.boards[0].items.push(item);
  assert.equal((await read(""))[0].story_url, undefined);
  assert.equal((await read(""))[0].story_json_url, undefined);
  day.boards.push({ platform: "weibo", items: [item] });
  assert.equal((await read(""))[1].story_json_url, undefined);
  assert.equal((await read(""))[1].story_url, undefined);
});

test("single-story JSON returns one source and never silently substitutes a different story or edition", async () => {
  const worker = await loadWorker();
  const date = "2026-12-10";
  const title = "星光大赏阵容";
  const item = { rank: 11, title, url: "https://s.weibo.com/weibo?q=" + encodeURIComponent(title),
    title_en: "Starlight Awards lineup", gloss: "Context", private_field: "not public",
    correction: { date: "2026-12-16", note: "Corrected quantity.", private_field: "internal" } };
  const day = { date, generated_at: date + "T01:10:00Z", boards: [
    { platform: "weibo", platform_en: "Weibo", items: [item, { ...item, rank: 12, correction: { ...item.correction, date: "2026-02-30" } }] },
  ] };
  const path = date + "/weibo/19hj3vukir47r";
  const read = (suffix: string, get = async () => day) => worker.fetch(
    new Request("https://api.hotlens.ai/brief/" + suffix), { BRIEFS: { get } }, { waitUntil() {} });
  const full = await (await read(date)).json();
  const r = await read(path);
  assert.equal(r.status, 200);
  const result = await r.json();
  assert.deepEqual(result.boards, [{ ...full.boards[0], items: [full.boards[0].items[0]] }]);
  assert.equal(result.date, date);
  assert.equal(result.generated_at, day.generated_at);
  assert.equal(result.boards[0].items[0].private_field, undefined);
  assert.deepEqual(result.boards[0].items[0].correction, { date: "2026-12-16", note: "Corrected quantity." });
  assert.equal(full.boards[0].items[1].correction, undefined);
  assert.equal((await read(path.replace("weibo","zhihu"))).status, 404);
  assert.equal((await read(path + "x")).status, 400);
  assert.equal((await read(path.slice(0,-1))).status, 404);
  assert.equal((await read(path, async () => { throw Error("read unavailable"); })).status, 503);
  assert.equal((await read(path, async () => ({...day,date:"2026-12-09"}))).status, 503);
  day.boards[0].items.push(item);
  assert.equal((await read(path)).status, 404);
});

test("a lone push or snapshot reports the same freshness on board and category reads", async t => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-16T01:00:00Z"));
  const worker = await loadWorker();
  const id = board.hashid;
  for (const source of ["webhook", "snapshot"]) {
    for (const [time, status, age] of [
      ["2026-12-16T00:59:00Z", "fresh", 60],
      ["2026-12-01T01:00:00Z", "stale", 15 * 86400],
      ["2999-01-01T00:00:00Z", "stale", null],
      ["invalid", "stale", null],
    ] as const) {
      const push = pushedBoard(id, board.name, time, "Stored headline");
      const saved = { ...board, items: push.items, source_fetched_at: time, last_success_at: time };
      const env = { SNAPSHOTS: r2({
        "v2/sources/watch/current.json": { generated_at: "2026-12-16T01:00:00Z", boards: source === "snapshot" ? [saved] : [{ ...board, items: [] }] },
        "v2/sources/rebang/current.json": { boards: [] },
        ...(source === "webhook" ? { ["v2/webhook/boards/" + id + "/current.json"]: push } : {}),
      }) };
      const read = async (path: string) => (await worker.fetch(new Request("https://api.hotlens.ai/v1/" + path), env, { waitUntil() {} })).json();
      const one = await read("boards/" + id);
      assert.equal(one.source, source);
      assert.equal(one.availability?.status, status, source + " " + time);
      assert.equal(one.availability.age_seconds, age);
      assert.equal(one.data.source_fetched_at, age === null ? null : time);
      if (age === null) assert.equal(one.availability.last_success_at, null);
      assert.equal(one.snapshot_age_minutes, age === null ? null : age / 60);
      assert.equal(one.data.stale, status === "stale");
      const group = await read("snapshot/news?boards=10");
      const row = group.data.boards.find((x: any) => x.hashid === id);
      assert.equal(row.stale, one.data.stale);
      assert.equal(row.availability.status, status);
      assert.equal(row.availability.age_seconds, age);
      assert.equal(row.source_fetched_at, one.data.source_fetched_at);
      assert.equal(group.data.generated_at, "2026-12-16T01:00:00.000Z");
    }
  }
});

test("a late capture improves last-good content without erasing a later failed attempt", async () => {
  const { mergePublishedShard } = await import("../worker/src/source-current-merge.ts");
  const capture = (hour: number) => {
    const stamp = new Date(Date.UTC(2026, 11, 3, hour)).toISOString();
    return { ...board, source_fetched_at: stamp, last_success_at: stamp, last_attempt_at: stamp,
      items: [{ ...board.items[0], title: "captured at " + hour }] };
  };
  const failure = { ...capture(1), last_attempt_at: capture(4).last_attempt_at,
    degraded: true, stale: true, last_error: "offline" };
  const publish = (row: typeof board) => ({ boards: [row], counts: { attempted: 1, succeeded: 1 } });
  for (const late of [capture(2), { ...capture(2), last_attempt_at: capture(5).last_attempt_at },
    { ...capture(2), degraded: true, stale: true,
    last_attempt_at: capture(3).last_attempt_at, last_error: "old error" }]) {
    const merged = mergePublishedShard({ boards: [failure] }, publish(late));
    assert.deepEqual(merged.boards[0], { ...capture(2), degraded: true, stale: true,
      last_attempt_at: failure.last_attempt_at, last_error: "offline" });
    assert.deepEqual(merged.counts, { attempted: 1, succeeded: 1, served: 1, degraded: 1 });
    assert.deepEqual(mergePublishedShard(merged, publish(capture(5))).boards, [capture(5)]);
  }
});
