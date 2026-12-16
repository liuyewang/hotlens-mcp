import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerGetHistory } from "../src/tools/getHistory.js";

const date = "2026-12-14";
const item = { rank: 1, title: "原题", url: "https://example.org/1", title_en: "Headline",
  gloss: "Context", source_fetched_at: "2026-12-13T14:00:08Z" };
const brief = { date, generated_at: "2026-12-14T01:10:00Z", boards: [
  { platform: "zhihu", items: [{ ...item, source_fetched_at: null }] },
  { platform: "weibo", items: [item, { ...item, rank: 2 }] },
] };

async function connect(t: TestContext) {
  const env = process.env;
  const root = mkdtempSync(join(tmpdir(), "brief-mcp-"));
  process.env = { ...env, HOTLENS_ARCHIVE_DIR: root, HOTLENS_BRIEF_DIR: root };
  const client = new Client({ name: "reader", version: "1" });
  const server = new McpServer({ name: "test", version: "1" });
  registerGetHistory(server);
  const [a, b] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    await client.close();
    await server.close();
    process.env = env;
    rmSync(root, { recursive: true, force: true });
  });
  await server.connect(a);
  await client.connect(b);
  return async (args: Record<string, unknown>) => {
    const r = await client.callTool({ name: "get_history", arguments: args });
    const text = (r.content as { text: string }[])[0].text;
    if (r.isError) throw Error(text);
    return JSON.parse(text);
  };
}

test("a fresh client can explicitly read public bilingual items while local history stays offline", async t => {
  const read = await connect(t);
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requests.push(String(url));
    return Response.json(brief);
  });
  assert.equal((await read({})).total_dates, 0);
  await assert.rejects(read({ date, lang: "en" }), /Nothing archived/);
  assert.equal(requests.length, 0);
  const latest = await read({ source: "public_brief", platform: "weibo", limit: 1 });
  assert.deepEqual(latest.items, [{ ...item, board: "weibo" }]);
  assert.equal(latest.source_url, "https://api.hotlens.ai/brief/" + date);
  assert.equal(latest.generated_at, brief.generated_at);
  const day = await read({ source: "public_brief", date, lang: "en" });
  assert.equal(day.items[0].source_fetched_at, null);
  assert.equal(day.items.length, 3);
  assert.equal((await read({})).total_dates, 0);
  assert.deepEqual(requests, ["https://api.hotlens.ai/brief", latest.source_url]);
});

test("missing and invalid public editions never substitute other dates or private records", async t => {
  const read = await connect(t);
  const args = { source: "public_brief", date };
  const responses = [new Response(null, { status: 404 }), new Response(null, { status: 503 }),
    Response.json({ ...brief, date: "2026-12-13" }), Response.json({ ...brief, boards: [] }),
    Response.json(brief)];
  const mock = t.mock.method(globalThis, "fetch", async () => responses.shift());
  await assert.rejects(read({ ...args, date: "2026-02-30" }), /valid YYYY-MM-DD/);
  assert.equal(mock.mock.callCount(), 0);
  for (const pattern of [/404/, /503/, /date/i, /invalid/i]) await assert.rejects(read(args), pattern);
  await assert.rejects(read({ ...args, platform: "unlisted" }), /platform/i);
  assert.equal(mock.mock.callCount(), 5);
});

test("public results keep board labels and expose boards omitted by the global limit", async t => {
  const read = await connect(t);
  const data = { ...brief, boards: [
    { platform: "weibo", platform_en: "Weibo Hot Search", items: [item, { ...item, rank: 2 }] },
    { platform: "douyin", platform_en: "Douyin Video Rankings", items: [
      { ...item, url: "https://www.douyin.com/video/7714363336838638763" },
    ] },
  ] };
  t.mock.method(globalThis, "fetch", async () => Response.json(data));
  const query = { source: "public_brief", date, limit: 1 };
  const sample = await read(query);
  assert.equal(sample.items[0].platform_en, "Weibo Hot Search");
  assert.equal(sample.count, 1);
  assert.equal(sample.truncated, true);
  assert.deepEqual(sample.coverage, [
    { board: "weibo", available: 2, returned: 1 },
    { board: "douyin", available: 1, returned: 0 },
  ]);
  const selected = await read({ ...query, platform: "douyin" });
  assert.equal(selected.items[0].platform_en, "Douyin Video Rankings");
  assert.equal(selected.items[0].board, "douyin");
  assert.equal(selected.truncated, false);
  assert.deepEqual(selected.coverage, [{ board: "douyin", available: 1, returned: 1 }]);
});

test("public MCP keeps the story link alongside the original and drops foreign citation hosts", async t => {
  const read = await connect(t);
  const story_url = "https://hotlens.ai/?brief=2026-12-14&board=weibo&story=1uywpcmstdvvg#story";
  t.mock.method(globalThis, "fetch", async () => Response.json({ ...brief, boards: [
    { platform: "weibo", items: [{ ...item, story_url, correction: { date: "2026-12-16", note: "Updated." } },
      { ...item, rank: 2, story_url: "https://example.org/", correction: { date: "bad", note: "Invalid" } }] },
  ] }));
  const result = await read({source: "public_brief", date});
  assert.equal(result.items[0].story_url, story_url);
  assert.equal(result.items[0].story_json_url, "https://api.hotlens.ai/brief/2026-12-14/weibo/1uywpcmstdvvg");
  assert.equal(result.items[0].url, item.url);
  assert.equal(result.items[1].story_url, undefined);
  assert.deepEqual(result.items[0].correction, { date: "2026-12-16", note: "Updated." });
  assert.equal(result.items[1].correction, undefined);
});

test("public JSON, RSS and MCP preserve Zhihu question IDs beyond integer precision", async t => {
  const { default: worker } = await import("../worker/src/index.ts");
  const read = await connect(t);
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const id = "2115872306731946888";
  assert.notEqual(String(Number(id)), id);
  const url = "https://www.zhihu.com/question/" + id;
  const edition = { date: today, generated_at: new Date().toISOString(), boards: [
    { platform: "zhihu", platform_en: "Zhihu", items: [{ ...item, url, source_fetched_at: null }] },
  ] };
  const serve = (input: string) => worker.fetch(new Request(input), {
    BRIEFS: { get: async (key: string) => key === "brief:" + today ? edition : null },
  } as any, { waitUntil() {} });
  t.mock.method(globalThis, "fetch", serve);
  const response = await read({ source: "public_brief", date: today, platform: "zhihu" });
  assert.equal(response.items[0].url, url);
  const exact = await read({ source: "public_brief", story_url: response.items[0].story_url });
  assert.deepEqual(exact.items, response.items);
  assert.equal(exact.source_url, response.items[0].story_json_url);
  for (const feed of ["brief.xml", "headlines.xml"]) {
    const xml = await (await serve("https://api.hotlens.ai/" + feed)).text();
    assert.ok(xml.includes("href=&quot;" + url + "&quot;"));
  }
});

const readerLink = "https://hotlens.ai/?brief=2026-12-14&board=weibo&story=1uywpcmstdvvg#story";
const recordLink = "https://api.hotlens.ai/brief/2026-12-14/weibo/1uywpcmstdvvg";
const cited = { ...item, story_url: readerLink, correction: { date, note: "Updated." } };
const single = { ...brief, scope: "story", boards: [{ platform: "weibo", items: [cited] }] };

test("a shared story reads one dated JSON record without requesting the homepage", async t => {
  const read = await connect(t);
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    requests.push(url);
    assert.equal(init.redirect, "error");
    return Response.json(single);
  });
  for (const story_url of [readerLink, recordLink, readerLink.replace("#story", "")]) {
    const result = await read({ source: "public_brief", story_url });
    assert.equal(result.scope, "story");
    assert.equal(result.source_url, recordLink);
    assert.deepEqual(result.items, [{ ...cited, board: "weibo", story_json_url: recordLink }]);
  }
  assert.deepEqual(requests, [recordLink, recordLink, recordLink]);
  assert.equal((await read({})).total_dates, 0);
});

test("invalid and conflicting citation requests cannot trigger a fetch", async t => {
  const read = await connect(t);
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json(brief));
  await assert.rejects(read({ story_url: readerLink }), /public_brief/);
  for (const story_url of ["", readerLink.replace("hotlens.ai", "example.org"), recordLink + "?private=1",
      readerLink.replace("weibo", "weibo&board=zhihu"), recordLink.replace(date, "2026-02-30"),
      recordLink.replace("weibo", ".."), recordLink + "12345"]) {
    await assert.rejects(read({ source: "public_brief", story_url }), /story_url/);
  }
  for (const extra of [{ date: "2026-12-13" }, { platform: "zhihu" }]) {
    await assert.rejects(read({ source: "public_brief", story_url: readerLink, ...extra }), /conflict/i);
  }
  assert.equal(mock.mock.callCount(), 0);
});

test("a missing or mismatched citation never falls back to the edition", async t => {
  const read = await connect(t);
  const replies = [new Response(null,{status:404}), Response.json(brief),
    Response.json({ ...single, date: "2026-12-13" }),
    ...[[item], [cited, cited], [{ ...cited, story_url: readerLink.replace("1uyw", "5ruy") }]]
      .map(items => Response.json({ ...single, boards: [{ platform: "weibo", items }] }))];
  const total = replies.length;
  const mock = t.mock.method(globalThis, "fetch", async () => replies.shift());
  for (let i=0; i<total; i++) {
    await assert.rejects(read({ source: "public_brief", story_url: recordLink }), /404|mismatch/i);
  }
  assert.equal(mock.mock.callCount(), total);
});

test("a correct-looking link cannot authenticate a different source, title or rank", async t => {
  const read = await connect(t);
  let row = cited;
  t.mock.method(globalThis, "fetch", async () => Response.json({
    ...single, boards: [{platform:"weibo", items:[row]}]
  }));
  for (const changed of [{ url: "https://example.org/2" }, { title: "其他" }, { rank: 2 }]) {
    row = { ...cited, ...changed };
    await assert.rejects(read({ source: "public_brief", story_url: readerLink }), /mismatch/i);
  }
  row = { ...cited, title_en: "Improved English" };
  const edited = await read({ source: "public_brief", story_url: recordLink });
  assert.equal(edited.items[0].title_en, row.title_en);
});

test("a full edition suppresses ambiguous or inconsistent permalinks even outside the requested limit", async t => {
  const read = await connect(t);
  let boards = [{ platform:"weibo", items:[cited] }];
  t.mock.method(globalThis, "fetch", async () => Response.json({ ...brief, boards }));
  const board = { platform:"weibo", items:[cited] };
  for (const batch of [
    [{ ...board, items:[{...cited, title:"换题"}] }],
    [{ ...board, items:[cited, {...cited, title_en:"Other translation"}] }],
    [board, board],
  ]) {
    boards = batch;
    const result = await read({ source: "public_brief", date, limit: 1 });
    assert.equal(result.source_url, "https://api.hotlens.ai/brief/" + date);
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].story_url, undefined);
    assert.equal(result.items[0].story_json_url, undefined);
  }
});

test("a reader URL reordered by an agent resolves to the original record in all six orders", async t => {
  const read = await connect(t);
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requests.push(url);
    return Response.json(single);
  });
  const [a, b, c] = new URL(readerLink).search.slice(1).split("&");
  for (const order of [[a,b,c], [a,c,b], [b,a,c], [b,c,a], [c,a,b], [c,b,a]]) {
    for (const suffix of ["", "#story"]) {
      const story_url = "https://hotlens.ai/?" + order.join("&") + suffix;
      const result = await read({ source: "public_brief", story_url });
      assert.equal(result.source_url, recordLink);
      assert.equal(result.items[0].story_url, readerLink);
    }
  }
  assert.deepEqual(requests, Array(12).fill(recordLink));
  for (const query of [[b,b,a,c], [b,c,c], [b,a,c,"other=1"], [b,a,c,""], [b,a,"story=%31uywpcmstdvvg"]]) {
    const story_url = "https://hotlens.ai/?" + query.join("&");
    await assert.rejects(read({ source: "public_brief", story_url }), /story_url/);
  }
  assert.equal(requests.length, 12);
});
