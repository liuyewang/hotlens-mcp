import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";
import { SERVICE_BOARDS } from "../src/archive/fromService.ts";
import publisher, { publishMorningBrief } from "../worker/src/daily-brief.ts";

const bundle = await build({entryPoints:["worker/src/daily-brief.ts"], bundle:true, write:false, format:"esm", external:["node:crypto"]});
const at = Date.parse("2026-01-02T01:10:00Z");
const key = "brief:2026-01-02";
const run = "cloud-2026-01-02-0800";
const stamp = "2026-01-02T00:00:25Z";
const dir = "v2/briefs/2026-01-02/";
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
      if (failure==="http") return Response.json({error:"private detail"},{status:503});
      const text=(await req.json()).messages[1].content;
      const rows=JSON.parse(text.split("Headlines:\n")[1]);
      if(failure==="short") rows.pop();
      const items=rows.map(({i})=>({i,en:"English "+i,gloss:"Source wording."}));
      if(failure==="duplicate") items.push({...items[0],i:"1"});
      if(failure==="blank") items[0].gloss=" ";
      let content=JSON.stringify({items});
      if(failure==="invalid" && calls===3) content='{"items":[{"en":"private detail"}';
      if(failure==="format") {
        const reversed=items.reverse().map(item=>({...item,i:String(item.i)}));
        content=JSON.stringify(calls===2 ? reversed : {items:reversed});
      }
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
test("quoted row IDs and a bare array preserve all 79 readings by source position with one call per board",async t=>{
  const r=await env(t,fixture(),"format");
  assert.equal(await r.invoke(),"ok");
  assert.equal(r.calls(),4);
  const day=await r.kv.get(key,"json");
  assert.deepEqual(day.boards.map(b=>b.items.length),[20,19,20,20]);
  for (const board of day.boards) {
    assert.deepEqual(await (await r.bucket.get(dir+"boards/"+board.platform+".json")).json(),board);
    board.items.forEach((row,i)=>{
      assert.equal(row.title,"标题"+i);
      assert.equal(row.title_en,"English "+(i+1));
      assert.equal(row.gloss,"Source wording.");
    });
  }
  assert.equal(await r.bucket.get(dir+"failed.json"),null);
});
test("reject last-good data before the first billable call",async t=>{
  const f=fixture();f.boards[3].source_fetched_at="2026-01-01T12:00:15Z";
  const r=await env(t,f);
  assert.notEqual(await r.invoke(),"ok");
  assert.equal(r.calls(),0);
  assert.equal(await r.kv.get(key),null);
});
for(const failure of ["http","short","duplicate","blank","invalid"])test("no partial publication or paid retry after "+failure,async t=>{
  const r=await env(t,fixture(),failure);
  assert.notEqual(await r.invoke(),"ok");
  assert.ok(await r.bucket.get(dir+"attempt.json"));
  assert.equal(await r.bucket.get(dir+"candidate.json"),null);
  await r.invoke();
  const late = failure==="invalid";
  assert.equal(r.calls(),late ? 3 : 1);
  assert.equal(await r.kv.get(key),null);
  const receipt=await (await r.bucket.get(dir+"failed.json"))?.json();
  assert.ok(receipt);
  assert.ok(Number.isFinite(Date.parse(receipt.finished_at)));
  assert.deepEqual(receipt,{
    run,finished_at:receipt.finished_at,platform:late ? "zhihu" : "weibo",
    stage:late || failure==="http" ? "translate" : "validate",
    category:late ? "BRIEF_INVALID_JSON" : failure==="http" ? "LLM_HTTP_ERROR" : "incomplete",
  });
  const saved=await r.bucket.list({prefix:dir+"boards/"});
  assert.deepEqual(saved.objects.map(o=>o.key),late ? [dir+"boards/douyin.json",dir+"boards/weibo.json"] : []);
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
  const receipt=await (await r.bucket.get(dir+"preflight-failed.json"))?.json();
  assert.equal(receipt?.platform,"bilibili");
  assert.equal(receipt?.stage,"input");
});

test("the scheduled publisher disables retries and records a missing key before reading or charging",async ()=>{
  let disabled=false;
  const writes=[];
  await assert.rejects(publisher.scheduled({scheduledTime:at,noRetry(){disabled=true;}},{
    SNAPSHOTS:{put:async (path,value)=>writes.push([path,JSON.parse(value)])}
  }),/configuration/);
  assert.ok(disabled);
  assert.equal(writes.length,1);
  assert.equal(writes[0][0],dir+"preflight-failed.json");
  assert.equal(writes[0][1].category,"configuration");
});

for (const failAt of ["transient","checkpoint","candidate","publish","receipt"]) test("storage fault at "+failAt+" is sanitized and never triggers another spend",async t=>{
  const objects=new Map();
  const warnings=t.mock.method(console,"warn",()=>{});
  let calls=0;
  t.mock.method(globalThis,"fetch",async (_url,init)=>{
    calls++;
    const rows=JSON.parse(JSON.parse(init.body).messages[1].content.split("Headlines:\n")[1]);
    const content=JSON.stringify({items:rows.map(({i})=>({i,en:"Headline",gloss:"Context."}))});
    return Response.json({choices:[{message:{content}}]});
  });
  const env={
    HOTLENS_LLM_API_KEY:"private test key",
    SNAPSHOTS:{
      get:async ()=>({json:async ()=>fixture()}),
      put:async (path,value,options)=>{
        assert.equal(options.onlyIf.etagDoesNotMatch,"*");
        if (objects.has(path)) return null;
        if (path===dir+"boards/douyin.json") {
          if (failAt==="transient") throw new Error("private storage error");
          if (failAt==="checkpoint") return null;
        }
        if (failAt==="candidate" && path.endsWith("/candidate.json")) return null;
        if (failAt==="receipt" && path.endsWith("/failed.json")) throw new Error("private receipt failure");
        objects.set(path,JSON.parse(value));
        return {};
      }
    },
    BRIEFS:{get:async ()=>null,put:async (key,value)=>{
      if(failAt!=="transient") throw new Error("private KV error");
      objects.set(key,JSON.parse(value));
    }}
  };
  if(failAt==="transient"){
    assert.equal(await publishMorningBrief(at,env),"published");
    assert.equal(calls,4);
    assert.equal(objects.has(dir+"boards/douyin.json"),false);
    assert.equal(objects.has(dir+"failed.json"),false);
    assert.deepEqual(objects.get(key).boards.map(b=>b.items.length),[20,19,20,20]);
    assert.deepEqual(objects.get(key),objects.get(dir+"candidate.json"));
    const warning=objects.get(dir+"warnings/douyin.json");
    assert.equal(warning.stage,"checkpoint");
    assert.equal(warning.category,"storage");
    assert.equal(warning.platform,"douyin");
    assert.equal(warnings.mock.callCount(),1);
    assert.doesNotMatch(JSON.stringify([warning,warnings.mock.calls[0].arguments]),/private|Headline|标题/);
    return;
  }
  const stage=failAt==="receipt" ? "publish" : failAt;
  await assert.rejects(publishMorningBrief(at,env),err=>err.message.includes(stage) && !err.message.includes("private"));
  assert.equal(await publishMorningBrief(at,env),"already attempted");
  assert.equal(calls,stage==="checkpoint" ? 2 : 4);
  assert.equal(objects.has(dir+"candidate.json"),stage==="publish");
  if(failAt!=="receipt"){
    const receipt=objects.get(dir+"failed.json");
    assert.equal(receipt.stage,stage);
    assert.equal(receipt.platform,stage==="checkpoint" ? "douyin" : null);
    assert.doesNotMatch(JSON.stringify(receipt),/private|Headline|标题/);
  }
});
