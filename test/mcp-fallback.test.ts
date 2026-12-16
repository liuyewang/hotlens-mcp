import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fetchCategorySnapshot } from "../src/sources/freeTier.js";
import { getBoardCatalogue } from "../src/sources/catalog.js";
import { registerListHotTopics } from "../src/tools/listHotTopics.js";
import { saveBriefs } from "../src/brief/store.js";

type ToolResult = { isError?: boolean; content: Array<{ text: string }> };
type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>;

function captureListHotTopics(): ToolHandler {
  let captured: ToolHandler | undefined;
  const server = {
    tool(...args: unknown[]) {
      captured = args[args.length - 1] as ToolHandler;
    },
  };
  registerListHotTopics(server as never);
  if (!captured) throw new Error("list_hot_topics was not registered");
  return captured;
}

function temporaryDirectory(t: { after(callback: () => void): void }): string {
  const directory = mkdtempSync(join(tmpdir(), "hotlens-contract-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("MCP snapshot reads fall back to the last successful disk copy with explicit staleness", async (t) => {
  const directory = temporaryDirectory(t);
  process.env.HOTLENS_SNAPSHOT_CACHE_DIR = directory;
  t.after(() => { delete process.env.HOTLENS_SNAPSHOT_CACHE_DIR; });
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const snapshot = {
    category: "news",
    generated_at: "2026-12-03T01:00:00.000Z",
    attempted: 1,
    ok: 1,
    boards: [{
      hashid: "KqndgxeLl9", name: "微博", display: "热搜", domain: "weibo.com",
      items: [{ rank: 1, title: "热点", url: "https://example.com/one" }],
    }],
  };
  globalThis.fetch = async () => new Response(JSON.stringify({ data: snapshot }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  const network = await fetchCategorySnapshot("news");
  assert.equal(network.source, "network");
  assert.ok(readFileSync(join(directory, "news.json"), "utf8"));

  globalThis.fetch = async () => { throw new Error("network offline"); };
  const disk = await fetchCategorySnapshot("news");
  assert.equal(disk.source, "disk");
  assert.equal(disk.stale, true);
  assert.equal(disk.generated_at, snapshot.generated_at);
  assert.match(disk.warning ?? "", /network offline/);
});

test("catalogue disk cache preserves an authoritative general category", async (t) => {
  const directory = temporaryDirectory(t);
  const path = join(directory, "boards.json");
  process.env.HOTLENS_CATALOGUE_PATH = path;
  t.after(() => { delete process.env.HOTLENS_CATALOGUE_PATH; });
  writeFileSync(path, JSON.stringify({
    version: 2,
    source: "hotlens",
    fetchedAt: Date.now(),
    boards: [{ hashid: "KqndgxeLl9", name: "微博", display: "热搜", domain: "weibo.com", cid: "-1", category: "general" }],
  }));
  const result = await getBoardCatalogue();
  assert.equal(result.source, "disk");
  assert.equal(result.boards[0]?.category, "general");
});

test("list_hot_topics preserves each board's source collection time", async (t) => {
  const directory = temporaryDirectory(t);
  process.env.HOTLENS_SNAPSHOT_CACHE_DIR = join(directory, "snapshots");
  process.env.HOTLENS_ARCHIVE_DIR = join(directory, "archive");
  t.after(() => { delete process.env.HOTLENS_SNAPSHOT_CACHE_DIR; delete process.env.HOTLENS_ARCHIVE_DIR; });
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const snapshot = {
    category: "news",
    generated_at: "2026-12-03T02:00:00.000Z",
    attempted: 1,
    ok: 1,
    boards: [{
      hashid: "KqndgxeLl9",
      name: "微博",
      display: "热搜",
      domain: "weibo.com",
      category: "general",
      groups: ["general"],
      freshAfterMinutes: 180,
      minItems: 5,
      source_fetched_at: "2026-12-03T01:00:00.000Z",
      items: [{ rank: 1, title: "真实标题", url: "https://example.com/story" }],
    }],
  };
  globalThis.fetch = async () => new Response(JSON.stringify({ data: snapshot }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  const result = await captureListHotTopics()({ category: "news", limit: 20, lang: "zh" });
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.items[0].fetched_at, "2026-12-03T01:00:00.000Z");
  assert.equal(payload.snapshot_generated_at, "2026-12-03T02:00:00.000Z");
});

test("list_hot_topics makes no per-board retry storm when snapshot and disk cache are unavailable", async (t) => {
  const directory = temporaryDirectory(t);
  process.env.HOTLENS_SNAPSHOT_CACHE_DIR = join(directory, "empty-cache");
  process.env.HOTLENS_ARCHIVE_DIR = join(directory, "archive");
  t.after(() => { delete process.env.HOTLENS_SNAPSHOT_CACHE_DIR; delete process.env.HOTLENS_ARCHIVE_DIR; });
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    throw new Error("worker offline");
  };
  const result = await captureListHotTopics()({ category: "news", limit: 20, lang: "zh" });
  assert.equal(result.isError, true);
  assert.equal(requests, 1);
  assert.match(result.content[0].text, /snapshot/i);
});

test("English category path exposes a brief note that references the brief", async (t) => {
  const directory = temporaryDirectory(t);
  process.env.HOTLENS_SNAPSHOT_CACHE_DIR = join(directory, "snapshots");
  process.env.HOTLENS_ARCHIVE_DIR = join(directory, "archive");
  process.env.HOTLENS_BRIEF_DIR = join(directory, "briefs");
  t.after(() => {
    delete process.env.HOTLENS_SNAPSHOT_CACHE_DIR;
    delete process.env.HOTLENS_ARCHIVE_DIR;
    delete process.env.HOTLENS_BRIEF_DIR;
  });
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const snapshot = {
    category: "news",
    generated_at: "2026-12-04T02:00:00.000Z",
    attempted: 1,
    ok: 1,
    boards: [{
      hashid: "KqndgxeLl9",
      name: "微博",
      display: "热搜",
      domain: "weibo.com",
      category: "general",
      groups: ["general"],
      source_fetched_at: "2026-12-04T01:00:00.000Z",
      items: [{ rank: 1, title: "真实标题", url: "https://example.com/story" }],
    }],
  };
  globalThis.fetch = async () => new Response(JSON.stringify({ data: snapshot }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  saveBriefs({
    date: "2026-12-04",
    generated_at: "2026-12-04T01:10:00.000Z",
    model: "deepseek-chat",
    boards: [{
      platform: "weibo",
      platform_en: "Weibo Hot Search",
      date: "2026-12-04",
      generated_at: "2026-12-04T01:10:00.000Z",
      model: "deepseek-chat",
      items: [{ rank: 1, title: "真实标题", url: "https://example.com/story", title_en: "A real headline", gloss: "A gloss." }],
    }],
  });

  const result = await captureListHotTopics()({ category: "news", lang: "en", limit: 8 });
  assert.notEqual(result.isError, true);
  const payload = JSON.parse(result.content[0].text);
  assert.ok(Array.isArray(payload.items));
  // The note must name the brief explicitly (release smoke asserts on /brief|untranslated/i).
  assert.match(payload.brief_note ?? "", /brief/i);
  // The honest exact-title match / zero-hit-is-not-a-failure semantics must stay intact.
  assert.match(payload.brief_note ?? "", /exact title|zero hits|not a failure/i);
});

test("fetchCategorySnapshot preserves optional item context fields from the live snapshot", async (t) => {
  const originalFetch = globalThis.fetch;
  const cacheDir = temporaryDirectory(t);
  process.env.HOTLENS_SNAPSHOT_CACHE_DIR = cacheDir;
  t.after(() => { globalThis.fetch = originalFetch; delete process.env.HOTLENS_SNAPSHOT_CACHE_DIR; });
  const richItem = {
    rank: 1,
    title: "真实标题",
    url: "https://example.com/story",
    published_at: "2026-12-03T01:00:00.000Z",
    duration_sec: 60,
    interactions: { views: "1131万", likes: "3.6万", comments: "3527", saves: "3763" },
  };
  globalThis.fetch = async () => Response.json({
    data: {
      category: "general",
      generated_at: "2026-12-03T02:00:00.000Z",
      attempted: 1,
      ok: 1,
      boards: [{ hashid: "L4MdA5ldxD", items: [richItem] }],
    },
  });
  const { fetchCategorySnapshot } = await import("../src/sources/freeTier.js");
  const snapshot = await fetchCategorySnapshot("general");
  assert.deepEqual(snapshot.boards[0].items[0], richItem);
});
