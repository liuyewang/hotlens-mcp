import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";

// Test-only entry point. No live model, production binding or scheduled trigger.
test("Worker can generate and reuse four board readings without local storage or filesystem imports", async t => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      import { briefBoard } from "./src/brief/enrich.ts";
      import { SERVICE_BOARDS, parseServiceBoard } from "./src/archive/fromService.ts";
      export default { async fetch(req, env) {
        const day = "2026-01-02";
        const previous = await env.BRIEFS.get("fixture", "json");
        const boards = [];
        try {
          for (const [platform, hashid] of Object.entries(SERVICE_BOARDS)) {
            const data = { hashid, stale: new URL(req.url).pathname === "/stale",
              source_fetched_at: "2026-01-02T00:00:00.000Z",
              items: Array.from({length: 20}, (_, i) => ({
                rank: i + 1, title: "中文标题" + i, url: "https://example.org/" + platform + "/" + i,
              })) };
            const rows = parseServiceBoard(platform, { data });
            const board = await briefBoard(platform, platform, rows, day,
              { apiKey: "mock", model: "mock", baseUrl: "https://model.invalid" }, previous?.[platform]);
            boards.push(board);
          }
        } catch { return new Response(null, { status: 503 }); }
        if (!previous) await env.BRIEFS.put("fixture", JSON.stringify(Object.fromEntries(boards.map(b => [b.platform, b]))));
        return Response.json(boards);
      }};
    ` }, external: ["node:crypto"], bundle: true, write: false, format: "esm", logLevel: "silent",
  });
  let calls = 0;
  let unavailable = true;
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: bundle.outputFiles[0].text, compatibilityDate: "2026-12-02",
    kvNamespaces: ["BRIEFS"], outboundService: request => {
      assert.equal(request.url, "https://model.invalid/chat/completions");
      if (unavailable) return Response.json({error: true}, {status: 503});
      calls++;
      const content = JSON.stringify({items: Array.from({length: 20}, (_, i) => ({i: i + 1, en: "Sample headline " + i, gloss: "A sample."}))});
      return Response.json({choices: [{message: {content}}]});
    },
  }));
  t.after(() => mf.dispose());
  const read = async () => {
    const res = await mf.dispatchFetch("https://local.test/");
    assert.equal(res.status, 200);
    return res.json();
  };
  assert.equal((await mf.dispatchFetch("https://local.test/")).status, 503);
  assert.equal(await (await mf.getKVNamespace("BRIEFS")).get("fixture"), null);
  unavailable = false;
  const first = await read();
  assert.equal(first.length, 4);
  assert.equal(calls, 4);
  for (const b of first) {
    assert.match(b.input_hash, /^[a-f0-9]{64}$/);
    assert.equal(b.items.length, 20);
    assert.equal(b.items[19].title_en, "Sample headline 19");
    assert.equal(b.items[0].source_fetched_at, "2026-01-02T00:00:00.000Z");
  }
  assert.equal((await mf.dispatchFetch("https://local.test/stale")).status, 503);
  assert.deepEqual(await read(), first);
  assert.equal(calls, 4);
});
