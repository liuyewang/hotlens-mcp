import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../worker/src/index.ts";

test("OpenAPI tools read the same dated and corrected record, with no fallback for gaps", async () => {
  const spec = JSON.parse(readFileSync(new URL("../site/openapi.json", import.meta.url)));
  const base = "https://api.hotlens.ai";
  assert.deepEqual(spec.servers, [{ url: base }]);
  assert.deepEqual(spec.security, []);
  const tools = {};
  for (const [path, methods] of Object.entries(spec.paths)) {
    assert.deepEqual(Object.keys(methods), ["get"]);
    const op = methods.get;
    const names = [...path.matchAll(/\{(\w+)\}/g)].map(m => m[1]);
    assert.deepEqual((op.parameters ?? []).map(p => p.name), names);
    for (const param of op.parameters ?? []) {
      assert.equal(param.in, "path");
      assert.equal(param.required, true);
      assert.equal(param.schema.type, "string");
    }
    assert.ok(!tools[op.operationId]);
    tools[op.operationId] = async (params = {}, status = 200) => {
      const url = base + path.replace(/\{(\w+)\}/g, (_, name) => params[name]);
      const res = await worker.fetch(new Request(url), {
        BRIEFS: { get: async key => key === "brief:" + date ? edition : null },
      }, { waitUntil() {} });
      assert.ok(op.responses[status]);
      assert.equal(res.status, status);
      return res.json();
    };
  }
  assert.equal(Object.keys(tools).length, 3);
  const date = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const correction = { date, note: "Updated translation." };
  const edition = { date, generated_at: new Date().toISOString(), boards: [
    { platform: "zhihu", platform_en: "Zhihu", items: [
      { rank: 2, title: "原题", title_en: "Headline", gloss: "Context", url: "https://example.org/2", correction },
    ] },
  ] };
  const latest = await tools.getLatestBrief();
  assert.deepEqual(await tools.getDatedBrief({ date }), latest);
  const item = latest.boards[0].items[0];
  const key = item.story_json_url.split("/").pop();
  const exact = await tools.getBriefStory({ date, platform: "zhihu", key });
  assert.equal(exact.scope, "story");
  assert.deepEqual(exact.boards, latest.boards);
  assert.deepEqual(item.correction, correction);
  assert.equal(item.source_fetched_at, null);
  assert.equal((await tools.getDatedBrief({ date: "2000-01-01" }, 404)).error, true);
  await tools.getBriefStory({ date, platform: "zhihu", key: "2" }, 404);
});
