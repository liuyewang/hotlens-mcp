import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  findBoard,
  getBoardCatalogue,
  resetBoardCatalogueForTests,
} from "../src/sources/catalog.js";
import { FREE_BOARDS } from "../src/sources/freeTier.js";
import { registerListBoards } from "../src/tools/listBoards.js";

const curated = Array.from({ length: 34 }, (_, index) => ({
  hashid: index === 0 ? "ARe1QZ2e7n" : `board-${index}`,
  name: index === 0 ? "拼多多" : `Board ${index}`,
  display: index === 0 ? "实时热销" : `Display ${index}`,
  domain: index === 0 ? "yangkeduo.com" : `board-${index}.example`,
  cid: "-1",
  category: index === 0 ? "shopping" : "general",
  groups: [index === 0 ? "shopping" : "general"],
}));

function isolate(t: any) {
  const directory = mkdtempSync(join(tmpdir(), "hotlens-catalogue-"));
  const path = join(directory, "boards.json");
  const originalFetch = globalThis.fetch;
  process.env.HOTLENS_CATALOGUE_PATH = path;
  delete process.env.HOTLENS_TOPHUB_KEY;
  resetBoardCatalogueForTests();
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete process.env.HOTLENS_CATALOGUE_PATH;
    resetBoardCatalogueForTests();
    rmSync(directory, { recursive: true, force: true });
  });
  return path;
}

test("a 34-board HotLens catalogue is authoritative and never falls through upstream", async (t) => {
  isolate(t);
  const urls: string[] = [];
  globalThis.fetch = async (input: any) => {
    urls.push(String(input));
    return new Response(JSON.stringify({ ok: true, data: curated }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const result = await getBoardCatalogue({ refresh: true });
  assert.equal(result.boards.length, 34);
  assert.deepEqual(urls, ["https://api.hotlens.ai/v1/catalogue"]);
});

test("a legacy 3992-board disk cache is not trusted", async (t) => {
  const path = isolate(t);
  writeFileSync(path, JSON.stringify({
    fetchedAt: Date.now(),
    boards: Array.from({ length: 3992 }, (_, i) => ({ ...curated[0], hashid: `old-${i}` })),
  }));
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, data: curated }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  const result = await getBoardCatalogue();
  assert.equal(result.source, "network");
  assert.equal(result.boards.length, 34);
});

test("Pinduoduo discovery returns only the readable curated board", async (t) => {
  isolate(t);
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, data: curated }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  let handler: any;
  const server = { tool(...args: any[]) { handler = args.at(-1); } };
  registerListBoards(server as never);
  const result = await handler({ query: "pinduoduo", limit: 20 });
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.total_boards, 34);
  assert.equal(payload.total_matching, 1);
  assert.equal(payload.boards[0].hashid, "ARe1QZ2e7n");
  assert.equal(payload.catalogue_source, "network");

  const shorthand = await handler({ query: "pdd", limit: 20 });
  const shorthandPayload = JSON.parse(shorthand.content[0].text);
  assert.equal(shorthandPayload.total_matching, 1);
  assert.equal(shorthandPayload.boards[0].hashid, "ARe1QZ2e7n");
});

test("a valid version-2 disk cache serves offline without a network call", async (t) => {
  const path = isolate(t);
  writeFileSync(path, JSON.stringify({
    version: 2,
    source: "hotlens",
    fetchedAt: Date.now(),
    boards: curated,
  }));
  let networkCalls = 0;
  globalThis.fetch = async () => {
    networkCalls += 1;
    throw new Error("network offline");
  };
  const result = await getBoardCatalogue();
  assert.equal(result.source, "disk");
  assert.equal(result.boards.length, 34);
  assert.equal(networkCalls, 0);
});

test("a failed network with no valid cache rejects without falling back to upstream nodes", async (t) => {
  isolate(t);
  const urls: string[] = [];
  globalThis.fetch = async (input: any) => {
    urls.push(String(input));
    throw new Error("network offline");
  };
  await assert.rejects(getBoardCatalogue(), /catalogue|offline|network/i);
  assert.ok(urls.length >= 1, "the curated endpoint must have been attempted");
  for (const url of urls) {
    assert.ok(!url.includes("tophubdata.com"), `upstream host must not be contacted: ${url}`);
    assert.ok(!/\/nodes\?p=/.test(url), `paged upstream catalogue must not be contacted: ${url}`);
  }
});

test("a memory hit preserves the network origin instead of leaking the internal memory label", async (t) => {
  isolate(t);
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, data: curated }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  const first = await getBoardCatalogue({ refresh: true });
  assert.equal(first.source, "network");
  const second = await getBoardCatalogue();
  assert.ok(["network", "disk"].includes(second.source), `unexpected catalogue source: ${second.source}`);
  assert.equal(second.source, "network");
});

test("a memory hit preserves the disk origin instead of relabeling it network", async (t) => {
  const path = isolate(t);
  writeFileSync(path, JSON.stringify({
    version: 2,
    source: "hotlens",
    fetchedAt: Date.now(),
    boards: curated,
  }));
  globalThis.fetch = async () => { throw new Error("network offline"); };
  const first = await getBoardCatalogue();
  assert.equal(first.source, "disk");
  const second = await getBoardCatalogue();
  assert.equal(second.source, "disk");
});

test("list_boards never exposes the internal memory source in its JSON payload", async (t) => {
  isolate(t);
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, data: curated }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  let handler: any;
  const server = { tool(...args: any[]) { handler = args.at(-1); } };
  registerListBoards(server as never);
  await handler({ limit: 20 });
  const again = await handler({ limit: 20 });
  const payload = JSON.parse(again.content[0].text);
  assert.ok(["network", "disk"].includes(payload.catalogue_source), `unexpected catalogue_source: ${payload.catalogue_source}`);
});

test("English catalogue labels and all advertised category memberships resolve to the correct board", async t => {
  isolate(t);
  const labels = JSON.parse(readFileSync(new URL("../scripts/boards-meta.json", import.meta.url), "utf8")).boards;
  globalThis.fetch = async () => Response.json({ data: FREE_BOARDS });
  let handler: any;
  registerListBoards({ tool(...args: any[]) { handler = args.at(-1); } } as never);
  const search = async (query: string, category?: string) =>
    JSON.parse((await handler({ query, category, limit: 40 })).content[0].text).boards;
  const { boards } = await getBoardCatalogue();
  const misses = [];
  for (const board of FREE_BOARDS) {
    const label = labels[board.hashid];
    const rows = await search(label);
    if (!rows.some((row: any) => row.hashid === board.hashid)) misses.push(label);
  }
  assert.deepEqual(misses, []);
  for (const board of FREE_BOARDS) {
    const label = labels[board.hashid];
    assert.equal(findBoard(boards, label.toUpperCase())?.hashid, board.hashid);
    for (const category of board.groups) {
      const rows = await search(label, category);
      assert.equal(rows.find((row: any) => row.hashid === board.hashid)?.label, label);
    }
  }
  assert.equal((await search("wechat")).length, 2);
  assert.equal((await search("wechat", "shopping")).length, 0);
  assert.equal(findBoard(boards, "taobao.com"), undefined);
  assert.equal(findBoard(boards, "36kr.com"), undefined);
  assert.equal((await search("WxPub00001"))[0].label, "WeChat Official Accounts");
});
