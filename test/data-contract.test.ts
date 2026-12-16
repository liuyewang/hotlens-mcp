import assert from "node:assert/strict";
import test from "node:test";

async function loadContract(): Promise<any> {
  try {
    return await import("../ops/lib/snapshot-contract.mjs");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ERR_MODULE_NOT_FOUND") return null;
    throw error;
  }
}

test("a failed collection keeps last-good items and their original fetch time", async () => {
  const contract = await loadContract();
  assert.ok(contract, "snapshot contract module must exist");

  const previous = {
    hashid: "board-1",
    name: "Example",
    display: "Hot",
    domain: "example.com",
    items: [{ rank: 1, title: "Known good", url: "https://example.com/1" }],
    source_fetched_at: "2026-12-03T01:00:00.000Z",
    content_hash: "old-hash",
  };
  const candidate = {
    ...previous,
    items: [],
    error: "selector timeout",
  };
  delete (candidate as any).source_fetched_at;
  delete (candidate as any).content_hash;

  const merged = contract.reconcileBoard({
    candidate,
    previous,
    attemptedAt: "2026-12-03T02:00:00.000Z",
  });

  assert.equal(merged.items[0].title, "Known good");
  assert.equal(merged.source_fetched_at, "2026-12-03T01:00:00.000Z");
  assert.equal(merged.last_attempt_at, "2026-12-03T02:00:00.000Z");
  assert.equal(merged.degraded, true);
  assert.equal(merged.last_error, "selector timeout");
  assert.equal(merged.content_hash, "old-hash");
});

test("successful reconciliation keeps every optional item field; a later failure serves last-good optional fields", async () => {
  const contract = await loadContract();
  assert.ok(contract, "snapshot contract module must exist");

  const candidate = {
    hashid: "board-1",
    name: "Example",
    display: "Hot",
    domain: "example.com",
    items: [{
      rank: 1,
      title: "First",
      url: "https://example.com/1",
      description: "A preserved note",
      published_at: "2026-12-03T01:00:00.000Z",
      duration_sec: 60,
      interactions: { views: "1131万", likes: "3.6万", comments: "3527", saves: "3763" },
      thumbnail: "https://example.com/cover.webp",
    }],
    source_fetched_at: "2026-12-03T01:00:00.000Z",
  };

  const merged = contract.reconcileBoard({
    candidate,
    previous: null,
    attemptedAt: "2026-12-03T02:00:00.000Z",
  });
  assert.deepEqual(merged.items[0], candidate.items[0]);

  const retry = contract.reconcileBoard({
    candidate: { ...candidate, items: [], error: "selector timeout" },
    previous: merged,
    attemptedAt: "2026-12-03T03:00:00.000Z",
  });
  assert.equal(retry.source_fetched_at, "2026-12-03T01:00:00.000Z");
  assert.deepEqual(retry.items[0], candidate.items[0]);
});

test("a successful collection hashes every item and records the actual fetch time", async () => {
  const contract = await loadContract();
  const base = {
    hashid: "board-1",
    name: "Example",
    display: "Hot",
    domain: "example.com",
    items: [
      { rank: 1, title: "First", url: "https://example.com/1" },
      { rank: 2, title: "Middle", url: "https://example.com/2" },
      { rank: 3, title: "Last", url: "https://example.com/3" },
    ],
  };
  const first = contract.reconcileBoard({
    candidate: base,
    previous: null,
    attemptedAt: "2026-12-03T02:00:00.000Z",
  });
  const changed = contract.reconcileBoard({
    candidate: {
      ...base,
      items: [base.items[0], { ...base.items[1], title: "Changed in the middle" }, base.items[2]],
    },
    previous: first,
    attemptedAt: "2026-12-03T03:00:00.000Z",
  });

  assert.equal(first.source_fetched_at, "2026-12-03T02:00:00.000Z");
  assert.equal(first.last_success_at, "2026-12-03T02:00:00.000Z");
  assert.equal(first.degraded, false);
  assert.match(first.content_hash, /^[a-f0-9]{64}$/);
  assert.notEqual(first.content_hash, changed.content_hash);
});

test("a source shard separates publish time, collection success and last-good serving", async () => {
  const contract = await loadContract();
  const previousBoard = {
    hashid: "board-1",
    name: "Example",
    display: "Hot",
    domain: "example.com",
    items: [{ rank: 1, title: "Known good", url: "https://example.com/1" }],
    source_fetched_at: "2026-12-03T01:00:00.000Z",
    last_success_at: "2026-12-03T01:00:00.000Z",
    content_hash: "old-hash",
  };
  const shard = contract.buildSourceShard({
    category: "watch",
    shard: 0,
    runId: "run-1",
    attemptedAt: "2026-12-03T02:00:00.000Z",
    publishedAt: "2026-12-03T02:00:05.000Z",
    candidates: [{ ...previousBoard, items: [], error: "upstream 503" }],
    previous: { boards: [previousBoard] },
  });

  assert.equal(shard.generated_at, "2026-12-03T02:00:05.000Z");
  assert.equal(shard.boards[0].source_fetched_at, "2026-12-03T01:00:00.000Z");
  assert.equal(shard.boards[0].degraded, true);
  assert.deepEqual(shard.counts, { attempted: 1, succeeded: 0, served: 1, degraded: 1 });
  assert.equal(contract.canPublishShard(shard, 0.7), false);
});

test("the free-board mirror contains all 34 boards and all 38 category memberships", async () => {
  const { FREE_BOARDS, boardsInCategory } = await import("../src/sources/freeTier.js");
  const ids = new Set(FREE_BOARDS.map((board) => board.hashid));
  const memberships = FREE_BOARDS.reduce((sum, board) => sum + (board.groups?.length ?? 1), 0);

  assert.equal(ids.size, 34);
  assert.equal(memberships, 38);
  assert.ok(boardsInCategory("news", 20).some((board) => board.hashid === "Jb0vmloB1G"));
  assert.ok(boardsInCategory("ent", 20).some((board) => board.hashid === "L4MdA5ldxD"));
  assert.ok(boardsInCategory("general", 20).some((board) => board.hashid === "L4MdA5ldxD"));
  assert.ok(boardsInCategory("tech", 20).some((board) => board.hashid === "WxPub00001"));
  assert.ok(boardsInCategory("news", 20).some((board) => board.hashid === "WxPub00001"));
});

test("collectors use authenticated R2 ingest without a hidden KV write when configured", async () => {
  let publisher: any = null;
  try { publisher = await import("../ops/lib/publish-snapshot.mjs"); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ERR_MODULE_NOT_FOUND") throw error;
  }
  assert.ok(publisher, "snapshot publisher module must exist");
  const calls: Array<{ url: string; init: any }> = [];
  let legacyWrites = 0;
  const result = await publisher.publishSnapshot({
    source: "watch",
    payload: { category: "watch", boards: [] },
    env: { HOTLENS_INGEST_URL: "https://api.hotlens.ai", HOTLENS_INGEST_SECRET: "secret" },
    fetchImpl: async (url: string, init: any) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ stored: true }), { status: 200 });
    },
    legacyPut: async () => { legacyWrites += 1; },
  });

  assert.equal(result.mode, "r2");
  assert.equal(legacyWrites, 0);
  assert.equal(calls[0].url, "https://api.hotlens.ai/admin/snapshot/watch");
  assert.equal(calls[0].init.headers.authorization, "Bearer secret");
});

test("collectors read last-good from R2 without requiring KV", async () => {
  const publisher = await import("../ops/lib/publish-snapshot.mjs");
  assert.equal(typeof publisher.readPreviousSnapshot, "function");
  let legacyReads = 0;
  const previous = { category: "watch", boards: [{ hashid: "board-1", items: [{}] }] };
  const result = await publisher.readPreviousSnapshot({
    source: "watch",
    env: { HOTLENS_INGEST_URL: "https://api.hotlens.ai/", HOTLENS_INGEST_SECRET: "secret" },
    fetchImpl: async (url: string, init: any) => {
      assert.equal(url, "https://api.hotlens.ai/admin/snapshot/watch");
      assert.equal(init.headers.authorization, "Bearer secret");
      return Response.json(previous);
    },
    legacyGet: async () => { legacyReads += 1; return null; },
  });
  assert.deepEqual(result, previous);
  assert.equal(legacyReads, 0);
});

test("legacy bulk KV uploads require an explicit migration opt-in", async (t) => {
  const previous = {
    token: process.env.CLOUDFLARE_API_TOKEN,
    account: process.env.CLOUDFLARE_ACCOUNT_ID,
    legacy: process.env.HOTLENS_ALLOW_LEGACY_KV,
  };
  t.after(() => {
    for (const [key, value] of Object.entries({
      CLOUDFLARE_API_TOKEN: previous.token,
      CLOUDFLARE_ACCOUNT_ID: previous.account,
      HOTLENS_ALLOW_LEGACY_KV: previous.legacy,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.CLOUDFLARE_API_TOKEN = "test-token";
  process.env.CLOUDFLARE_ACCOUNT_ID = "test-account";
  delete process.env.HOTLENS_ALLOW_LEGACY_KV;
  const { uploadConfigFromEnv } = await import("../src/snapshot/upload.js");
  assert.throws(() => uploadConfigFromEnv(), /HOTLENS_ALLOW_LEGACY_KV/);
  process.env.HOTLENS_ALLOW_LEGACY_KV = "1";
  assert.equal(uploadConfigFromEnv().accountId, "test-account");
});

test("service archive preserves source time and refuses to invent a collection time", async () => {
  const { parseServiceBoard } = await import("../src/archive/fromService.js");
  const raw = [{ rank: 1, title: "Archived", url: "https://example.com/a" }];
  const source = parseServiceBoard("weibo", {
    generated_at: "2026-12-03T02:00:00.000Z",
    data: { source_fetched_at: "2026-12-03T01:00:00.000Z", items: raw },
  });
  assert.equal(source[0]?.fetched_at, "2026-12-03T01:00:00.000Z");
  const future = "2999-01-01T00:00:00Z";
  assert.throws(() => parseServiceBoard("weibo", {
    generated_at: future, data: { source_fetched_at: future, items: raw },
  }), /no valid source collection time/);
  const fallback = parseServiceBoard("weibo", {
    generated_at: "2026-12-03T02:00:00.000Z", data: { source_fetched_at: future, items: raw },
  });
  assert.equal(fallback[0].source_fetched_at, null);
  assert.equal(fallback[0].fetched_at, "2026-12-03T02:00:00.000Z");
  const legacy = parseServiceBoard("weibo", {
    generated_at: "2026-12-03T02:00:00.000Z",
    data: { items: raw },
  });
  assert.equal(legacy[0]?.fetched_at, "2026-12-03T02:00:00.000Z");
  assert.throws(() => parseServiceBoard("weibo", {
    generated_at: "invalid",
    data: { source_fetched_at: null, items: raw },
  }), /collection time/);
});

test("archive refuses retained service rankings even when the request succeeds", async () => {
  const { parseServiceBoard } = await import("../src/archive/fromService.js");
  const data = {
    source_fetched_at: "2026-12-03T01:00:00.000Z",
    items: [{ rank: 1, title: "Previous capture", url: "https://example.com/1" }],
  };
  for (const flags of [{ stale: true }, { degraded: true }]) {
    assert.throws(() => parseServiceBoard("weibo", { data: { ...data, ...flags } }), /stale|degraded/);
  }
  for (const availability of [{ status: "stale" }, { status: "unavailable" }, { status: "fresh", degraded: true }]) {
    assert.throws(() => parseServiceBoard("weibo", { data, availability }), /stale|degraded|unavailable/);
  }
  assert.equal(parseServiceBoard("weibo", { data, availability: { status: "fresh" } }).length, 1);
});
