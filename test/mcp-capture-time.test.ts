import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { resetBoardCatalogueForTests } from "../src/sources/catalog.js";
import { resetCacheForTests } from "../src/sources/registry.js";
import { registerCrossPlatformView } from "../src/tools/crossPlatformView.js";
import type { HotItem, CrossPlatformRow } from "../src/types.js";
import { registerListHotTopics } from "../src/tools/listHotTopics.js";

const captured = "2025-12-14T14:00:09.423Z";
const generated = "2025-12-14T14:00:21.791Z";
const board = { hashid: "KqndgxeLl9", name: "微博", display: "热搜", domain: "weibo.com" };
const stories = [
  { title: "热点", rank: 1, url: "https://example.org/one" },
  { title: "第二", rank: 2, url: "https://example.org/two" },
];

function mixedSources(u: URL) {
  if (u.pathname === "/v1/boards/mproPpoq6O") {
    return { generated_at: generated, data: { source_fetched_at: captured, items: stories } };
  }
  if (u.hostname === "weibo.com") return { ok: 1, data: { realtime: [{ word: "热点" }] } };
  throw new Error("unavailable");
}

// Exercise the MCP boundary, including its actual catalogue, source cache and error handling.
async function connect(t: TestContext, respond: (url: URL) => unknown) {
  const dir = mkdtempSync(join(tmpdir(), "hotlens-mcp-time-"));
  const env = process.env;
  process.env = {
    ...env,
    HOTLENS_ARCHIVE_DIR: join(dir, "archive"),
    HOTLENS_SNAPSHOT_CACHE_DIR: join(dir, "snapshots"),
    HOTLENS_CATALOGUE_PATH: join(dir, "boards.json"),
  };
  resetCacheForTests();
  resetBoardCatalogueForTests();
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const u = new URL(url);
    return Response.json(u.pathname === "/v1/catalogue" ? { data: [board] } : respond(u));
  });
  const server = new McpServer({ name: "hotlens-test", version: "1" });
  registerListHotTopics(server);
  registerCrossPlatformView(server);
  const client = new Client({ name: "citation-test", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    await client.close();
    await server.close();
    process.env = env;
    resetCacheForTests();
    resetBoardCatalogueForTests();
    rmSync(dir, { force: true, recursive: true });
  });
  await server.connect(right);
  await client.connect(left);
  return async (args: Record<string, unknown>, name = "list_hot_topics") => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0].text;
    if (result.isError) throw new Error(text);
    return JSON.parse(text);
  };
}

test("board lookup and its warm cache report the source capture, not MCP response time", async t => {
  const call = await connect(t, () => ({
    generated_at: generated,
    data: { ...board, source_fetched_at: captured, items: stories },
  }));
  const first = await call({ board: board.hashid, limit: 1 });
  const second = await call({ board: board.domain, limit: 2 });
  assert.equal(second.cached, true);
  for (const result of [first, second]) {
    assert.equal(result.items[0].fetched_at, captured);
    assert.equal(result.fetched_at, captured);
    assert.ok(Date.parse(result.responded_at) > Date.parse(generated));
  }
  assert.equal(second.items[1].fetched_at, captured);
});

test("a cached Zhihu capture stays dated when mixed with a just-fetched source", async t => {
  const call = await connect(t, mixedSources);
  const zhihu = await call({ platform: "zhihu", limit: 1 });
  assert.equal(zhihu.fetched_at, captured);
  assert.equal(zhihu.items[0].fetched_at, captured);
  const mixed = await call({ limit: 1 });
  assert.equal(mixed.fetched_at, captured);
  assert.equal(mixed.items.find((it: HotItem) => it.platform === "zhihu").fetched_at, captured);
  const fresh = mixed.items.find((it: HotItem) => it.platform === "weibo").fetched_at;
  assert.ok(Date.parse(fresh) > Date.parse(captured));
  assert.ok(Date.parse(mixed.responded_at) >= Date.parse(fresh));
});

test("a legacy snapshot without a source timestamp is explicitly identified on cache hits too", async t => {
  const call = await connect(t, () => ({ generated_at: generated, data: { items: stories } }));
  const first = await call({ board: board.hashid, limit: 1 });
  const second = await call({ board: board.hashid, limit: 1 });
  assert.equal(second.cached, true);
  for (const result of [first, second]) {
    assert.equal(result.fetched_at, generated);
    assert.equal(result.items[0].fetched_at, generated);
    assert.equal(result.items[0].source_fetched_at, null);
    assert.match(result.warnings.join(" "), /snapshot generation time/);
  }
});

test("a board with missing, invalid or future times cannot become a fresh ranking", async t => {
  let source: unknown = null;
  const call = await connect(t, () => ({
    generated_at: "invalid",
    data: { source_fetched_at: source, items: stories },
  }));
  for (source of [null, "invalid", "2999-01-01T00:00:00Z", "2025-02-30T10:00:00Z", "2025-04-01"]) {
    resetCacheForTests();
    await assert.rejects(call({ board: board.hashid }), /collection time/);
  }
});

test("a category retains valid board captures and skips a neighbour with no usable time", async t => {
  const call = await connect(t, () => ({
    data: { category: "news", attempted: 2, ok: 2, generated_at: "invalid", boards: [
      { ...board, source_fetched_at: captured, items: stories },
      { ...board, hashid: "other", domain: "example.org", source_fetched_at: null, items: stories },
    ] },
  }));
  const payload = await call({ category: "news" });
  assert.equal(payload.count, 2);
  assert.equal(payload.boards_read.length, 1);
  assert.equal(payload.snapshot_generated_at, null);
  assert.equal(payload.fetched_at, captured);
  assert.equal(payload.items[0].fetched_at, captured);
  assert.match(payload.warnings.join(" "), /collection time/);
});

test("cross-platform matches and misses name the time of each scan, even when cached", async t => {
  const call = await connect(t, mixedSources);
  const hit = await call({ query: "热点", limit: 1 }, "cross_platform_view");
  const miss = await call({ query: "未找到", limit: 1 }, "cross_platform_view");
  for (const result of [hit, miss]) {
    assert.equal(result.fetched_at, captured);
    const zhihu = result.rows.find((row: CrossPlatformRow) => row.platform === "zhihu");
    assert.equal(zhihu.fetched_at, captured);
    assert.equal(zhihu.rank, result === hit ? 1 : null);
    const weibo = result.rows.find((row: CrossPlatformRow) => row.platform === "weibo");
    assert.ok(Date.parse(weibo.fetched_at) > Date.parse(captured));
    assert.ok(Date.parse(weibo.fetched_at) <= Date.parse(result.responded_at));
    assert.ok(result.rows.filter((row: CrossPlatformRow) => row.unavailable).every((row: CrossPlatformRow) => !row.fetched_at));
  }
});

test("source stale and degraded flags follow the item through the cache and comparison", async t => {
  const call = await connect(t, u => {
    if (!u.pathname.startsWith("/v1/boards/")) throw new Error("unavailable");
    return {
      generated_at: generated,
      data: { source_fetched_at: captured, degraded: true, stale: true, items: stories },
    };
  });
  const byName = await call({ board: board.domain, limit: 1 });
  const direct = await call({ platform: "zhihu", limit: 1 });
  const compared = await call({ query: "热点", limit: 1 }, "cross_platform_view");
  for (const result of [byName, direct, compared]) {
    const example = result.items?.[0] ?? result.rows.find((row: CrossPlatformRow) => row.platform === "zhihu");
    assert.equal(example.stale, true);
    assert.equal(example.degraded, true);
    assert.equal(result.stale, true);
    assert.equal(result.degraded, true);
    assert.match(result.warnings.join(" "), /stale/i);
  }
});

test("a local archive fallback cites the captured item, not when the file was last saved", async t => {
  const call = await connect(t, () => { throw new Error("offline"); });
  const { saveDay } = await import("../src/archive/store.js");
  saveDay({
    date: "2025-12-15",
    captured_at: "2025-12-15T01:00:00Z",
    platforms: { zhihu: [{ ...stories[0], platform: "zhihu", fetched_at: captured }] },
  });
  const archived = await call({ platform: "zhihu", limit: 1 });
  assert.equal(archived.stale, true);
  assert.equal(archived.archived_date, "2025-12-15");
  assert.equal(archived.fetched_at, captured);
  assert.equal(archived.items[0].fetched_at, captured);
});

test("a category honours computed availability even when the raw stale flag was false", async t => {
  const call = await connect(t, () => ({
    data: { category: "news", generated_at: generated, attempted: 1, ok: 1, boards: [
      { ...board, source_fetched_at: captured, stale: false, availability: { status: "stale" }, items: stories },
    ] },
  }));
  const result = await call({ category: "news" });
  assert.equal(result.snapshot_generated_at, generated);
  assert.equal(result.stale, true);
  assert.equal(result.items[0].stale, true);
});
