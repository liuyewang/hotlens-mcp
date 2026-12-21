import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/src/payments-live.mjs";

test("live preflight never enables checkout or accepts a caller-selected shop", async () => {
  const env = { WAFFO_MODE:"prod", LIVE_ACCESS:"a".repeat(64), WAFFO_STORE_ID:"other" };
  const req = (path, key = env.LIVE_ACCESS) => worker.fetch(new Request("https://example.org/" + path,
    {method:"POST",headers:{Authorization:"Bearer " + key}}), env);
  for (const path of ["checkout","webhook","check?store=other","invite","download"])
    assert.equal((await req(path)).status,404);
  assert.equal((await req("check","b".repeat(64))).status,404);
  assert.equal((await req("check")).status,503);
  env.LIVE_ACCESS = "";
  assert.equal((await req("check")).status,404);
});

import { invite, startOrder, purchasePage } from "../worker/src/report-purchase.mjs";
import { queueDelivery } from "../worker/src/report-mail.mjs";

test("only a single verified inbox can open its locked $19 order",async()=>{
  const rows = new Map(), calls = [], links = [];
  const env = {WAFFO_MODE:"prod",WAFFO_STORE_ID:"shop",EV_PRODUCT:"ev",EV_SHA256:"hash",LIVE_ACCESS:"a".repeat(64),RESEND_API_KEY:"mock",
    REPORTS:{
      async put(k,v,o) {
        if (o.onlyIf.etagMatches ? o.onlyIf.etagMatches !== rows.get(k) : rows.has(k)) return null;
        rows.set(k,v); return true;
      },
      async get(k){const v=rows.get(k);return v && {etag:v,text:async()=>v,json:async()=>JSON.parse(v)}}
    }};
  const client={checkout:{anonymous:{async create(params,options){
    assert.equal(options.idempotencyKey,params.orderMerchantExternalId);
    calls.push(params);return {checkoutUrl:"https://pancake.waffo.ai/test"};
  }}}};
  const send=async(_,to,subject,text)=>links.push(text.match(/confirm#([a-f0-9]{64})/)[1]);
  assert.equal(await invite(env,"bad\n@example.org","ip",send),400);
  for(const email of ["a@example.org","b@example.org"]) {
    assert.equal(await invite(env,email,"ip",send),202);
    const token=links.at(-1);
    const results=await Promise.all([startOrder(env,client,token),startOrder(env,client,token)]);
    assert.equal(results.filter(Boolean).length,1);
    const call=calls.at(-1);
    assert.equal(call.buyerEmail,email);
    assert.equal(call.lockBuyerEmail,true);
    assert.equal(call.allowPromotionCodes,false);
    const order=JSON.parse(rows.get("prod/shop/checkouts/"+call.orderMerchantExternalId));
    assert.equal(order.subtotal,"19.00");
    order.state="paid";
    assert.equal(queueDelivery(env,order).delivery.state,"pending");
    assert.equal(queueDelivery(env,{...order,verified:false}).delivery,undefined);
  }
  assert.notEqual(calls[0].orderMerchantExternalId,calls[1].orderMerchantExternalId);
  assert.equal(await startOrder(env,client,"0".repeat(64)),null);
  for (const confirm of [true,false]) {
    const page=await purchasePage(confirm).text();
    assert.match(page,/US\$19 once/);
    assert.match(page,/Full refund within 7 days/);
    new Function(page.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1]);
  }
});

test("a verified buyer cannot be silently moved to a different edition",async()=>{
  const rows=new Map();
  const env={LIVE_ACCESS:"k",EV_PRODUCT:"ev",EV_SHA256:"old",REPORTS:{
    get:async k=>rows.get(k),put:async(k,v)=>{rows.set(k,{json:async()=>JSON.parse(v)});return true}
  }};
  let token;
  await invite(env,"a@example.org","ip",async(_,to,subject,text)=>{token=text.split("confirm#")[1].slice(0,64)});
  env.EV_SHA256="new";
  assert.equal(await startOrder(env,{},token),null);
});

import {file, matchesEdition} from "../worker/src/report-editions.mjs";
test("production checks the original edition and file as a pair",()=>{
  const env={WAFFO_MODE:"prod",EV_SHA256:"b".repeat(64)};
  const prior={file:"HotLens-EV-Reporting-Guide-2026-12-17.zip",sha256:"a99c4bcc11958e98c7c8815dcbadac800dd978158308e9d2e2cac5b7282018a4"};
  assert.ok(matchesEdition(env,prior));
  assert.ok(matchesEdition(env,{file,sha256:env.EV_SHA256}));
  assert.ok(!matchesEdition(env,{...prior,file}));
  assert.ok(!matchesEdition(env,{...prior,sha256:env.EV_SHA256}));
});

test("a stale Waffo title blocks checkout even at the correct price", async()=>{
  const {inspect}=await import("../worker/src/payments-live.mjs");
  const {createHash}=await import("node:crypto");
  const env={SALES:"open",EV_PRODUCT:"id",WAFFO_MERCHANT_ID:"merchant",RESEND_API_KEY:"key",
    EV_SHA256:createHash("sha256").update("zip").digest("hex"),REPORTS:{}};
  const product={id:"id",name:"China EV Intelligence — December 17, 2026",status:"active",
    prices:[{currency:"USD",priceInfo:{amount:"19.00",taxCategory:"digital_goods"}}]};
  const client={graphql:{query:async()=>({data:{me:{id:"merchant"},onetimeProducts:[product]}})}};
  env.REPORTS.get=async()=>({size:3,arrayBuffer:async()=>new TextEncoder().encode("zip")});
  assert.equal((await inspect(env,client)).checkout,false);
  product.name="China EV Intelligence — December 21, 2026";
  assert.equal((await inspect(env,client)).checkout,true);
});

test("an expired checkout offers a fresh email without forwarding the old token",async()=>{
  const html=await purchasePage(true).text();
  assert.match(html,/<a href="\/buy">Request a new checkout link<\/a>/);
  assert.match(html,/r.status===410/);
  assert.doesNotMatch(html,/href="\/buy[#?]/);
});
