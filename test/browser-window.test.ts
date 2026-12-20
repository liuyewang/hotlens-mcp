import {test} from "node:test";
import assert from "node:assert/strict";
import {browserTarget} from "../worker/src/browser-boards.ts";
import {auditWindow} from "../ops/browser-window.ts";

const hour = 3600000;
const start = Date.parse("2026-12-19T12:10:00Z");
const end = start + 24*hour;

function sample() {
  const objects = new Map<string,any>();
  for (let i=-24;i<24;i++) {
    const time = start - 600000 + i*hour;
    const target = browserTarget(time);
    if (!target) continue;
    const scheduled = new Date(time).toISOString();
    const run_id = "browser-"+scheduled.slice(0,13)+"-"+target.key;
    const timestamp = new Date(time+60000).toISOString();
    const hashid = target.hashid;
    const items = Array.from({length:20},(_,i)=>({
      title:"Title "+i, rank:i+1,url:target.key==="pdd"
        ? "https://mobile.yangkeduo.com/duo_coupon_landing.html?goods_id="+(i+1)
        : "https://"+target.domain+"/item/"+i,
    }));
    objects.set(run_id+"attempt",{scheduled});
    objects.set(run_id+"completed",{run_id,hashid,timestamp,count:20});
    objects.set(run_id+".json",{run_id,category:"rebang",boards:[{hashid,source_fetched_at:timestamp,items}]});
  }
  return objects;
}
test("complete independent day requires twelve valid runs and continuous coverage",()=>{
  const objects=sample();
  const check=()=>auditWindow(start,end,key=>objects.get(key));
  assert.equal(check().pass,true);
  assert.equal(check().successes,12);
  assert.equal(auditWindow(start,end-12*hour,key=>objects.get(key)).pass,false);
  objects.delete("browser-2026-12-19T07-pddcompleted");
  assert.equal(check().successes,12);
  assert.equal(check().pass,false);
  assert.equal(check().maxGapHours.pdd,12);
});
test("missing, failed and malformed captures cannot be replaced by current data",()=>{
  const id="browser-2026-12-19T13-pdd";
  for(const alter of [
    (m:Map<string,any>)=>m.delete(id+"attempt"),
    (m:Map<string,any>)=>m.set(id+"failed",{reason:"http"}),
    (m:Map<string,any>)=>m.get(id+".json").boards[0].items[1].rank=1,
    (m:Map<string,any>)=>m.get(id+".json").boards[0].items[1].url="https://yangkeduo.com.invalid/item",
    (m:Map<string,any>)=>m.get(id+"completed").timestamp="2026-12-22T00:00:00Z",
  ]) {
    const m=sample();alter(m);
    const report=auditWindow(start,end,key=>m.get(key));
    assert.equal(report.successes,11);
    assert.equal(report.pass,false);
  }
});

test("PDD evidence requires unique product IDs even with different tracking URLs",()=>{
  const objects=sample();
  const items=objects.get("browser-2026-12-19T13-pdd.json").boards[0].items;
  items[1].title=items[0].title;
  assert.equal(auditWindow(start,end,key=>objects.get(key)).pass,true);
  items[1].url=items[0].url+"&pid=123";
  assert.equal(auditWindow(start,end,key=>objects.get(key)).pass,false);
});
