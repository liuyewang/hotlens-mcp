import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import worker from "../worker/src/index.ts";
import { browserTarget, parseBoard } from "../worker/src/browser-boards.ts";

const at = (hour:number) => Date.UTC(2026,11,17,hour);
const target = browserTarget(at(9))!;
function sample(domain = "mp.weixin.qq.com", count = 20) {
  const links = Array.from({ length: count }, (_, i) => ({
    text: "Title " + i, attributes: [{ name:"href", value:domain === "mobile.yangkeduo.com"
      ? "https://mobile.yangkeduo.com/duo_coupon_landing.html?goods_id="+(i+1)
      : "https://" + domain + "/s/" + i }],
  }));
  return [{results:links.map(r=>({text:r.text+"\nSummary\nAccount\n1小时前"}))},{results:[]},{results:[]},{results:links}];
}
test("browser slots are disjoint from paid collection and ledger, max gap seven hours", () => {
  const cron = readFileSync("worker/wrangler.toml","utf8").match(/crons = \[\s*"0 ([\d,]+) /)![1].split(",").map(Number);
  const hours = Array.from({length:24},(_,i)=>i);
  assert.deepEqual(cron,hours.filter(i=>[0,12,15].includes(i)||browserTarget(at(i))));
  for (const key of ["wechat","pdd","xiaohongshu"]) {
    const slots=hours.filter(i=>browserTarget(at(i))?.key===key);
    assert.equal(slots.length,4);
    assert.ok(slots.every((h,i)=>(slots[i+1]??slots[0]+24)-h<=7 && ![0,12,15].includes(h)));
  }
});
test("rejects short, duplicate, wrong-host and ambiguous table results",()=>{
  assert.equal(parseBoard(target,sample())[0].extra,"Account · 1小时前");
  assert.throws(()=>parseBoard(target,sample(undefined,10)));
  assert.throws(()=>parseBoard(target,sample("mp.weixin.qq.com.example.org")));
  const duplicate=sample();
  duplicate[3].results[1]=duplicate[3].results[0];
  assert.throws(()=>parseBoard(target,duplicate));
  const table=[{results:[]},{results:[{text:target.heading,left:0,width:120}]},
    {results:sample()[3].results.map(link=>({...link,left:30,width:60}))},{results:[]}];
  assert.equal(parseBoard(target,table).length,20);
  table[1].results[0].text="其他榜";
  assert.throws(()=>parseBoard(target,table));
});
test("scheduled browser publishes once, preserves siblings, leaves current unchanged on failure",async()=>{
  const current="v2/sources/rebang/current.json";
  const data=new Map<string,any>([[current,{boards:[{hashid:"existing",items:[{}]}]}]]);
  let calls=0;
  const env={
    BROWSER:{async quickAction(action:string,opts:any){
      calls++;
      assert.equal(action,"scrape");
      assert.equal(opts.url,target.url);
      return Response.json({success:true,result:sample(undefined,calls===1?20:10)});
    }},
    SNAPSHOTS:{
      async get(k:string){return data.has(k)?{etag:"test",json:async()=>data.get(k)}:null;},
      async put(k:string,v:string,opts:any){
        if(opts?.onlyIf?.etagDoesNotMatch && data.has(k))return null;
        data.set(k,JSON.parse(v));return {};
      }
    }
  };
  async function run(hour:number){
    const work:Promise<unknown>[]=[];
    await worker.scheduled({scheduledTime:at(hour)},env as never,{waitUntil:p=>work.push(p)});
    await Promise.all(work);
  }
  await run(9);await run(9);
  assert.equal(calls,1);
  const saved=data.get(current);
  assert.deepEqual(saved.boards.map((b:any)=>b.hashid),["existing",target.hashid]);
  assert.equal(saved.boards[1].items.length,20);
  await assert.rejects(run(16));
  assert.equal(data.get(current),saved);
});

test("visible card metrics keep the source order, unknown formats stay empty",()=>{
  const cards=sample("www.xiaohongshu.com");
  cards[0].results[0].text="Title 0\n12-13\n1259万\n38.3万\n1.4万\n6万";
  const rows=parseBoard(browserTarget(at(2))!,cards);
  assert.deepEqual(rows[0].interactions,{views:"1259万",likes:"38.3万",comments:"1.4万",saves:"6万"});
  assert.equal(rows[1].interactions,undefined);
  const goods=sample("mobile.yangkeduo.com");
  goods[0].results[0].text="Title 0\n券后 ¥19.00\n销量 1616";
  assert.equal(parseBoard(browserTarget(at(1))!,goods)[0].extra,"券后¥19.00 · 销量1616");
});

test("browser failures leave diagnostic receipts without content, credentials or retries", async()=>{
  const { collectBrowserBoard } = await import("../worker/src/browser-boards.ts");
  for (const [reason, reply] of [
    ["rate_limit", () => new Response("private detail", {status:429})],
    ["incomplete", () => Response.json({success:true,result:sample(undefined,10)})],
    ["transport", () => { throw new Error("private detail"); }],
    ["bad_entry", () => Response.json({success:true,result:sample("private.example")})],
  ] as const) {
    const stored=new Map<string,string>();
    const bucket={get:async()=>null,put:async(k:string,v:string)=>{
      if(stored.has(k))return null;
      stored.set(k,v); return {};
    }};
    let calls=0;
    const run=()=>collectBrowserBoard(target,at(9),bucket,{quickAction:async()=>{calls++;return reply();}});
    await assert.rejects(run(),e=>!String(e).includes("private"));
    await run();
    const receipt=stored.get("v2/browser/browser-2026-12-17T09-wechat/failed.json");
    assert.ok(receipt);
    assert.equal(JSON.parse(receipt).reason,reason);
    assert.doesNotMatch(receipt,/private|Title|https:/);
    assert.equal(stored.size,2);
    assert.equal(calls,1);
  }
});

test("wait for populated table rows across split headers and record safe provider codes", async()=>{
  const { collectBrowserBoard } = await import("../worker/src/browser-boards.ts");
  const saved=new Map<string,string>();
  let selector="";
  await assert.rejects(collectBrowserBoard(target,at(9),{
    get:async()=>null,put:async(k,v)=>{saved.set(k,v);return {};}
  },{quickAction:async(_,options:any)=>{
    selector=options.waitForSelector.selector;
    return Response.json({errors:[{code:1234,message:"private detail"}]},{status:422});
  }}));
  assert.ok(selector.includes('table tr:nth-child(20 of tr:has('));
  const record=saved.get("v2/browser/browser-2026-12-17T09-wechat/failed.json")!;
  assert.equal(JSON.parse(record).provider_code,1234);
  assert.doesNotMatch(record,/private/);
});

test("PDD accepts equal names only for distinct goods and rejects tracking variants",()=>{
  const pdd=browserTarget(at(1))!;
  const data=sample("mobile.yangkeduo.com");
  const links=data[3].results as {text:string,attributes:{value:string}[]}[];
  const link=(id:number)=>"https://mobile.yangkeduo.com/duo_coupon_landing.html?goods_id="+id;
  links[1].text=links[0].text;
  assert.equal(parseBoard(pdd,data).length,20);
  links[1].text="Another title";
  for (const invalid of [link(1)+"&pid=9",link(2)+"&goods_id=3",link(0),link(2).replace("goods_id","other")]) {
    links[1].attributes[0].value=invalid;
    assert.throws(()=>parseBoard(pdd,data));
  }
});
