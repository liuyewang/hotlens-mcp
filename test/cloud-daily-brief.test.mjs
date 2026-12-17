import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";
import { SERVICE_BOARDS } from "../src/archive/fromService.ts";

const bundle = await build({entryPoints:["worker/src/daily-brief.ts"], bundle:true, write:false, format:"esm", external:["node:crypto"]});
const at = Date.parse("2026-01-02T01:10:00Z");
const key = "brief:2026-01-02";
const run = "cloud-2026-01-02-0800";
const stamp = "2026-01-02T00:00:25Z";
function fixture() {
  return {category:"watch", run_id:run, boards:Object.values(SERVICE_BOARDS).map((hashid,j) => ({
    hashid, source_fetched_at:stamp, degraded:false, stale:false,
    items:Array.from({length:j===1?19:24}, (_,i)=>({rank:i+1,title:"标题"+i,url:"https://example.org/"+hashid+"/"+i}))
  }))};
}
async function env(t, input=fixture(), failure="") {
  let calls=0;
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules:true, script:bundle.outputFiles[0].text, compatibilityDate:"2026-12-02",
    r2Buckets:["SNAPSHOTS"], kvNamespaces:["BRIEFS"], bindings:{HOTLENS_LLM_API_KEY:"test-only"},
    outboundService:async req=>{
      calls++;
      assert.equal(req.url,"https://api.deepseek.com/v1/chat/completions");
      if (failure==="http") return Response.json({error:true},{status:503});
      const text=(await req.json()).messages[1].content;
      const rows=JSON.parse(text.split("Headlines:\n")[1]);
      if(failure==="short") rows.pop();
      const content=JSON.stringify({items:rows.map(({i})=>({i,en:"English "+i,gloss:"Source wording."}))});
      return Response.json({choices:[{message:{content}}]});
    }
  }));
  t.after(()=>mf.dispose());
  const bucket=await mf.getR2Bucket("SNAPSHOTS");
  await bucket.put("v2/snapshots/watch/"+run+".json",JSON.stringify(input));
  const kv=await mf.getKVNamespace("BRIEFS");
  const worker=await mf.getWorker();
  return {kv,bucket,calls:()=>calls,invoke:async (scheduledTime=at)=>(await worker.scheduled({scheduledTime,cron:"10 1 * * *"})).outcome};
}
test("two deliveries of the same cron cost four model requests in total and keep the actual short board", async t=>{
  const r=await env(t);
  await Promise.all([r.invoke(),r.invoke()]);
  assert.equal(r.calls(),4);
  const day=await r.kv.get(key,"json");
  assert.equal(day.date,"2026-01-02");
  assert.deepEqual(day.boards.map(b=>b.items.length),[20,19,20,20]);
  assert.ok(day.boards.every(b=>b.items.every(i=>i.source_fetched_at===stamp)));
  assert.deepEqual(await (await r.bucket.get("v2/briefs/2026-01-02/candidate.json")).json(),day);
  await r.kv.put(key,'{"correction":"human edit"}');
  await r.invoke();
  assert.equal(await r.kv.get(key),'{"correction":"human edit"}');
  assert.equal(r.calls(),4);
});
test("reject last-good data before the first billable call",async t=>{
  const f=fixture();f.boards[3].source_fetched_at="2026-01-01T12:00:15Z";
  const r=await env(t,f);
  assert.notEqual(await r.invoke(),"ok");
  assert.equal(r.calls(),0);
  assert.equal(await r.kv.get(key),null);
});
for(const failure of ["http","short"])test("no partial publication or paid retry after "+failure,async t=>{
  const r=await env(t,fixture(),failure);
  assert.notEqual(await r.invoke(),"ok");
  await r.invoke();
  assert.equal(r.calls(),1);
  assert.equal(await r.kv.get(key),null);
});

test("a previously corrected edition prevents any model requests, even without a reservation",async t=>{
  const r=await env(t);
  await r.kv.put(key,'{"correction":"keep this"}');
  assert.equal(await r.invoke(),"ok");
  assert.equal(r.calls(),0);
  assert.equal(await r.kv.get(key),'{"correction":"keep this"}');
});

test("a missing board cannot be charged as a complete edition",async t=>{
  const f=fixture();f.boards.pop();
  const r=await env(t,f);
  assert.notEqual(await r.invoke(),"ok");
  assert.equal(r.calls(),0);
  assert.equal(await r.bucket.get("v2/briefs/2026-01-02/attempt.json"),null);
});
