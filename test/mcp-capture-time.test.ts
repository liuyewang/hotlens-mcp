import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { saveBriefs } from "../src/brief/store.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { resetBoardCatalogueForTests } from "../src/sources/catalog.js";
import { resetCacheForTests } from "../src/sources/registry.js";
import { registerCrossPlatformView } from "../src/tools/crossPlatformView.js";
import type { HotItem, CrossPlatformRow } from "../src/types.js";
import { registerGetHistory } from "../src/tools/getHistory.js";
import { todayLocal } from "../src/archive/store.js";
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
async function connect(t: TestContext, respond: (url: URL) => unknown, catalogue = [board]) {
  const dir = mkdtempSync(join(tmpdir(), "hotlens-mcp-time-"));
  const env = process.env;
  process.env = {
    ...env,
    HOTLENS_BRIEF_DIR: join(dir, "briefs"),
    HOTLENS_ARCHIVE_DIR: join(dir, "archive"),
    HOTLENS_SNAPSHOT_CACHE_DIR: join(dir, "snapshots"),
    HOTLENS_CATALOGUE_PATH: join(dir, "boards.json"),
  };
  resetCacheForTests();
  resetBoardCatalogueForTests();
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const u = new URL(url);
    return Response.json(u.pathname === "/v1/catalogue" ? { data: catalogue } : respond(u));
  });
  const server = new McpServer({ name: "hotlens-test", version: "1" });
  registerListHotTopics(server);
  registerGetHistory(server);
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
  assert.equal(archived.items[0].stale, true);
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

test("English context belongs to a single board observation, including in category results", async t => {
  const call = await connect(t, u => u.pathname.startsWith("/v1/snapshot/") ? {
    data: { category: "general", generated_at: generated, attempted: 1, ok: 1,
      boards: [{ ...board, hashid: "mproPpoq6O", domain: "zhihu.com", source_fetched_at: captured, items: stories }] },
  } : mixedSources(u));
  const day = { date: "2025-12-15", generated_at: "2025-12-15T01:10:00Z", model: "fixture" };
  const item = { ...stories[0], title_en: "Headline", gloss: "Context", source_fetched_at: captured };
  const save = (edits: Partial<typeof item>) => saveBriefs({
    ...day, boards: [{ ...day, platform: "zhihu", platform_en: "Zhihu", items: [{ ...item, ...edits }] }],
  });
  const read = () => call({ platform: "zhihu", limit: 1, lang: "en" });
  for (const edits of [{ url: stories[1].url }, { rank: 2 }, { source_fetched_at: generated },
    { source_fetched_at: undefined }, { title: "另一条" }]) {
    save(edits);
    const result = await read();
    assert.equal(result.items[0].title, item.title);
    assert.equal(result.items[0].gloss, undefined, JSON.stringify(edits));
  }
  save({});
  assert.equal((await read()).items[0].title_en, "Headline");
  const category = await call({ category: "general", lang: "en", limit: 1 });
  assert.equal(category.items[0].platform, "zhihu.com");
  assert.equal(category.items[0].gloss, "Context");
  assert.equal((await call({ platform: "zhihu", limit: 1 })).items[0].gloss, undefined);
});

test("a wider category reaches the service and a narrower cached copy is disclosed", async t => {
  let offline = false;
  const call = await connect(t, url => {
    if (offline) throw Error("offline");
    const count = Number(url.searchParams.get("boards") ?? 3);
    const boards = Array.from({ length: 6 }, (_, i) => ({
      ...board, hashid: "board" + i, source_fetched_at: captured, items: stories,
    }));
    return { data: { category: "ent", attempted: 6, ok: 6, generated_at: generated, boards: boards.slice(0, count) } };
  });
  const request = { category: "ent", boards: 8, limit: 1 };
  assert.equal((await call(request)).boards_read.length, 6);
  assert.equal((await call({ category: "ent", limit: 1 })).boards_read.length, 3);
  offline = true;
  const fallback = await call(request);
  assert.equal(fallback.stale, true);
  assert.ok(fallback.items.length > 0 && fallback.items.every((item: HotItem) => item.stale === true));
  assert.equal(fallback.boards_read.length, 3);
  assert.match(fallback.warnings.join(" "), /cached snapshot contains 3/i);
});

test("a fresh English request explains the public option without making an extra request", async t => {
  const paths: string[] = [];
  const call = await connect(t, u => {
    paths.push(u.pathname);
    if (u.pathname.startsWith("/v1/snapshot/")) return {
      data: { category: "news", generated_at: generated, attempted: 1, ok: 1,
        boards: [{ ...board, source_fetched_at: captured, items: stories }] },
    };
    if (u.pathname.startsWith("/v1/boards/")) return { generated_at: generated, data: {source_fetched_at: captured, items: stories} };
    return mixedSources(u);
  });
  for (const query of [{ platform: "weibo" }, { category: "news" }, { board: board.hashid }]) {
    const result = await call({ ...query, lang: "en" });
    assert.ok(result.items.length);
    assert.equal(result.items[0].title_en, undefined);
    assert.equal(result.brief_date, undefined);
    assert.match(result.brief_note, /get_history.*public_brief/);
    assert.match(result.brief_note, /different capture/i);
    assert.match(result.brief_note, /no local brief/i);
  }
  assert.equal((await call({ platform: "weibo" })).brief_note, undefined);
  assert.equal(paths.some(path => path.includes("brief") || path.includes("chat")), false);
});

test("an empty live category stays empty without destroying the last usable offline copy", async t => {
  let mode = "empty";
  const call = await connect(t, () => {
    if (mode === "offline") throw Error("offline");
    const items = mode === "empty" ? [] : mode === "recovered" ? stories.slice(1) : stories;
    return { data: { category: "news", generated_at: generated, attempted: 1, ok: items.length ? 1 : 0,
      boards: [{ ...board, source_fetched_at: captured, items }] } };
  });
  const read = () => call({ category: "news", limit: 2 });
  await assert.rejects(read, /No items/);
  mode = "offline";
  await assert.rejects(read, /No current or cached/);
  mode = "normal";
  assert.equal((await read()).items.length, 2);
  mode = "empty";
  await assert.rejects(read, /No items/);
  mode = "offline";
  const cached = await read();
  assert.equal(cached.items.length, 2);
  assert.ok(cached.items.every((item: HotItem) => item.stale && item.fetched_at === captured));
  mode = "recovered";
  const recovered = await read();
  assert.equal(recovered.stale, false);
  assert.equal(recovered.items[0].stale, undefined);
  mode = "offline";
  const latest = await read();
  assert.deepEqual(latest.items.map((item: HotItem) => item.title), [stories[1].title]);
  assert.equal(latest.items[0].stale, true);
});

test("malformed category data never substitutes an unrelated archive or poisons the disk copy", async t => {
  let boards: unknown[] = [null];
  const call = await connect(t, () => ({
    data: { category: "news", generated_at: generated, attempted: 1, ok: 1, boards },
  }));
  const { saveDay } = await import("../src/archive/store.js");
  saveDay({
    date: "2025-12-15", captured_at: generated,
    platforms: { douyin: [{ ...stories[1], platform: "douyin", fetched_at: captured }] },
  });
  const read = () => call({ category: "news", limit: 1 });
  await assert.rejects(read, /No current or cached.*news/);
  boards = [{ ...board, source_fetched_at: captured, items: stories }];
  assert.equal((await read()).snapshot_source, "network");
  for (boards of [[null], [{ ...board, items: [null] }], [{ ...board, items: [{}] }]]) {
    const result = await read();
    assert.equal(result.snapshot_source, "disk");
    assert.equal(result.items[0].board_hashid, board.hashid);
    assert.equal(result.items[0].stale, true);
    assert.match(result.warnings.join(" "), /unexpected shape/);
  }
});

test("named boards join only unique translations for their own capture and keep corrections", async t => {
  const call = await connect(t, u => {
    assert.equal(u.pathname, "/v1/boards/" + board.hashid);
    return { generated_at: generated, data: { source_fetched_at: captured, items: stories } };
  });
  const day = { date: "2025-12-15", generated_at: "2025-12-15T01:10:00Z", model: "fixture" };
  const correction = { date: day.date, note: "Corrected translation." };
  const first = { ...stories[0], source_fetched_at: captured, title_en: "Verified", gloss: "Context", correction };
  const other = { ...first, ...stories[1], title_en: "Second" };
  const weibo = { ...day, platform: "weibo", platform_en: "Weibo", items: [first, other] };
  const request = { board: board.hashid, lang: "en", limit: 2 };
  saveBriefs({ ...day, boards: [weibo, { ...weibo, platform: "zhihu", items: [{ ...first, title_en: "Wrong" }] }] });
  const response = await call(request);
  assert.equal(response.items[0].title_en, "Verified");
  assert.deepEqual(response.items[0].correction, correction);
  assert.equal(response.items[0].platform, board.domain);
  assert.equal((await call({ ...request, lang: "zh" })).items[0].title_en, undefined);
  const duplicate = { ...first, title_en: "Conflicting" };
  for (const boards of [
    [{ ...weibo, items: [first, duplicate, duplicate, other] }],
    [weibo, { ...weibo, items: [duplicate] }],
  ]) {
    saveBriefs({ ...day, boards });
    const result = await call(request);
    assert.equal(result.items[0].title_en, undefined);
    assert.equal(result.items[0].correction, undefined);
    assert.equal(result.items[1].title_en, "Second");
  }
  saveBriefs({ ...day, generated_at: "2025-12-14T13:59:59Z", boards: [weibo] });
  assert.equal((await call(request)).items[0].title_en, undefined);
});

test("an explicit board identity mismatch cannot supply a named board or its archive", async t => {
  const { parseServiceBoard } = await import("../src/archive/fromService.js");
  const payload = { generated_at: generated, data: { hashid: "mproPpoq6O", source_fetched_at: captured, items: stories } };
  const call = await connect(t, () => payload);
  await assert.rejects(call({ board: board.hashid, lang: "en" }), /board identity/i);
  assert.throws(() => parseServiceBoard("weibo", payload), /board identity/i);
});

test("an archive collision warns the reader without losing the response or leaking paths", async t => {
  const call = await connect(t, u => {
    if (u.pathname.startsWith("/v1/snapshot/")) return {
      data: { category: "news", generated_at: generated, attempted: 1, ok: 1,
        boards: [{ ...board, source_fetched_at: captured, items: stories }] },
    };
    return { generated_at: generated, data: { source_fetched_at: captured, items: stories } };
  });
  const archive = process.env.HOTLENS_ARCHIVE_DIR;
  process.env.HOTLENS_ARCHIVE_DIR = process.env.HOTLENS_BRIEF_DIR;
  for (const query of [{ board: board.hashid }, { platform: "zhihu" }, { category: "news" }]) {
    const response = await call(query);
    assert.equal(response.items[0].title, stories[0].title);
    assert.match(response.warnings.join(" "), /not saved.*local archive/i);
    assert.ok(!response.warnings.join(" ").includes(process.env.HOTLENS_BRIEF_DIR!));
  }
  process.env.HOTLENS_ARCHIVE_DIR = archive;
  const recovered = await call({ platform: "zhihu" });
  assert.doesNotMatch(recovered.warnings.join(" "), /not saved/i);
});

test("local history keeps 36Kr lists separate across named and category queries", async t => {
  const boards = ["Q1Vd5Ko85R", "qndgNRZvLl"].map((hashid, i) => ({
    hashid, domain: "36kr.com", name: "36氪", display: i ? "收藏榜" : "24小时热榜",
    source_fetched_at: captured, items: stories.map(row => ({ ...row, title: hashid + row.rank })),
  }));
  const [hot, saved] = boards;
  const call = await connect(t, url => {
    if (url.pathname === "/v1/snapshot/tech") {
      return { data: { generated_at: generated, category: "tech", boards: [hot], attempted: 1, ok: 1 } };
    }
    const data = boards.find(b => url.pathname === "/v1/boards/" + b.hashid);
    assert.ok(data);
    return { generated_at: generated, data };
  }, boards);
  const history = (platform: string) => call({ date: todayLocal(), platform }, "get_history");
  for (const b of boards) await call({ board: b.hashid, limit: 2 });
  assert.equal((await history(hot.domain)).count, 4);
  await call({ category: "tech", boards: 1, limit: 2 });
  assert.equal((await history(hot.domain)).count, 4);
  for (const b of [hot, saved]) {
    const result = await history(b.hashid);
    assert.deepEqual(result.items.map((x: HotItem) => x.title), b.items.map(x => x.title));
    assert.ok(result.items.every((x: { board_hashid: string }) => x.board_hashid === b.hashid));
  }
});

test("cross-platform results disclose actual title coverage and avoid implying a common event", async t => {
  let calls = 0;
  const call = await connect(t, u => {
    calls++;
    if (u.pathname !== "/v1/boards/mproPpoq6O") throw new Error("unavailable");
    const items = ["house prices", "U.S. sports", "US cinema"].map((title, i) =>
      ({ title, rank: i + 1, url: "https://example.org/" + i }));
    return { generated_at: generated, data: { source_fetched_at: captured, items } };
  });
  const result = await call({query: "US", limit: 30}, "cross_platform_view");
  const row = result.rows.find((r: CrossPlatformRow) => r.platform === "zhihu");
  assert.equal(row.rank, 2);
  assert.equal(row.scanned, 3);
  assert.equal(row.matches, 2);
  assert.equal(result.best_rank, 2);
  assert.equal(result.platforms_covering, 1);
  assert.match(result.note, /same event/i);
  assert.ok(result.rows.some((r: CrossPlatformRow) => r.unavailable));
  assert.ok(result.rows.filter((r: CrossPlatformRow) => r.unavailable)
    .every((r: CrossPlatformRow) => r.scanned === 0 && r.matches === null));
  const before = calls;
  await assert.rejects(call({query: " #! "}, "cross_platform_view"), /keyword/i);
  assert.equal(calls, before);
});
