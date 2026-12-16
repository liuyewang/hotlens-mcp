import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const workflow = JSON.parse(readFileSync(new URL("../examples/bilingual-headlines.n8n.json", import.meta.url)));
const [start, http, code] = workflow.nodes;
const execute = (...days) => runInNewContext("(function () {" + code.parameters.jsCode + "})()", {
  $input: { all: () => days.map(json => ({ json })) },
}, { timeout: 1000 });

test("manual n8n example only reads a fixed public edition", () => {
  assert.equal(workflow.active, false);
  assert.deepEqual(workflow.nodes.map(n => n.type), ["manualTrigger","httpRequest","code"].map(n => "n8n-nodes-base." + n));
  for (const [a,b] of [[start,http],[http,code]]) {
    assert.equal(workflow.connections[a.name].main[0][0].node,b.name);
  }
  assert.equal(http.parameters.url, "https://api.hotlens.ai/brief/2026-12-16");
  assert.equal(http.parameters.method, "GET");
  assert.ok(workflow.nodes.every(n => !n.credentials));
});

const row = { title: "安娜丝塔夏", title_en: "Character trailer", url: "https://example.org/a",
  source_fetched_at: null, rank: 3, correction: {date:"2026-12-16", note:"Updated name"} };
const day = { date:"2026-12-16", generated_at:"2026-12-16T01:10:29Z", boards:[{
  platform:"bilibili", items:[row,{...row,title:"年度总结",title_en:"Year in review",gloss:"Anastasya",correction:{note:"Anastasya"}},
  {...row,title:"预告",title_en:"ANASTASYA",rank:7}]}] };

test("n8n matches only the two title fields and keeps the exact record and input index", () => {
  const matches = execute(day,day);
  assert.equal(matches.length,4);
  assert.deepEqual(Array.from(matches,m=>m.json.rank),[3,7,3,7]);
  assert.deepEqual(Array.from(matches,m=>m.pairedItem.item),[0,0,1,1]);
  assert.equal(matches[0].json.source_fetched_at,null);
  assert.equal(matches[0].json.correction.note,row.correction.note);
  assert.equal(matches[0].json.date,day.date);
  assert.equal(matches[0].json.platform,"bilibili");
  assert.equal(matches[0].json.url,row.url);
  assert.equal(matches[0].json.story_url,null);
});

test("invalid input fails visibly while a valid edition without matches returns no rows", () => {
  for (const invalid of [{}, {error:"missing"}, {...day,scope:"story"}, {...day,boards:[]}]) {
    assert.throws(()=>execute(invalid),/edition/);
  }
  assert.equal(execute({...day,boards:[{platform:"weibo",items:[{...row,title:"标题",title_en:"Other"}]}]}).length,0);
});
