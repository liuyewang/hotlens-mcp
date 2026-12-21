import test from "node:test";
import assert from "node:assert/strict";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import {replaceDelivery} from "../worker/src/report-mail.mjs";
import worker, { settle, stillPaid } from "../worker/src/payments-test.mjs";

const id = "hl-ev-test-" + "1".repeat(32);
const storeId = "STO_shop", mode = "test", buyerEmail = "hello@hotlens.ai";
const env = { WAFFO_MODE: mode, WAFFO_STORE_ID: storeId, TEST_ORDER: id,
  WAFFO_MERCHANT_ID: "MER_2D5F8G3H1K4M6N9P0Q7R8S", EV_PRODUCT: "ev", TEST_ACCESS: "a".repeat(64) };
const price = { currency: "USD", subtotal: "19.00", taxAmount: "1.52", total: "20.52" };
const order = { id: "ORD_1", buyerEmail, orderMerchantExternalId: id, status: "completed",
  currency: "USD", priceSnapshot: price };
const payment = { id: "PAY_1", orderId: order.id, orderMerchantExternalId: id, status: "succeeded",
  refundStatus: "none", snapshotAmountDetails: price };
const paid = { mode, storeId, eventType: "order.completed", eventId: "one", data: { ...price,
  orderMerchantExternalId: id, buyerEmail, paymentId: payment.id, orderId: order.id,
  orderStatus: "completed", paymentStatus: "succeeded", chargedAmount: price.total } };
const refund = { ...paid, eventType: "refund.succeeded", eventId: "two",
  data: { ...paid.data, refundStatus: "succeeded", refundedAmount: price.total } };
const query = async () => ({ data: { me: { id: "MER_2D5F8G3H1K4M6N9P0Q7R8S" }, onetimeOrders: [order], payment } });
const client = { graphql: { query } };

test("sandbox refuses public checkout, wrong environment and unsigned events", async () => {
  const send = (path, settings, headers) => worker.fetch(new Request("https://test/" + path,
    { method: "POST", body: JSON.stringify(paid), headers }), settings);
  assert.equal((await send("checkout", env)).status, 404);
  assert.equal((await send("audit", env)).status, 404);
  assert.equal((await send("check", { ...env, WAFFO_MODE: "prod" }, { Authorization: "Bearer " + env.TEST_ACCESS })).status, 404);
  assert.equal((await send("webhook", env, { "X-Waffo-Signature": "bad" })).status, 400);
  assert.equal((await settle(env, client, { ...paid, storeId: "other" })).status, 403);
  assert.equal((await settle(env, client, { ...paid, mode: "prod" })).status, 403);
});

test("R2 commits receipt with access once, including concurrent and out of order deliveries", async t => {
  const mf = new Miniflare(convertV4MiniflareOptions({ workers: [{ name: "test", script: "addEventListener('fetch',()=>{})",
    compatibilityDate: "2026-12-02", r2Buckets: ["REPORTS"] }] }));
  t.after(() => mf.dispose());
  const bucket = await mf.getR2Bucket("REPORTS");
  const settings = { ...env, REPORTS: bucket };
  const key = "test/STO_shop/orders/ORD_1";
  const get = async () => (await bucket.get(key))?.json();
  const send = event => settle(settings, client, event);
  assert.equal((await send(paid)).status, 409);
  await bucket.put("test/STO_shop/checkouts/" + id, JSON.stringify({ mode, storeId, buyerEmail, productId: "ev",
    currency: "USD", subtotal: "19.00", orderMerchantExternalId: id, file: "HotLens-EV.zip" }));
  await assert.rejects(send({ ...paid, data: { ...paid.data, subtotal: "9.00" } }));
  await assert.rejects(settle({ ...settings, REPORTS: { get: k => bucket.get(k), put: async () => { throw Error("offline"); } } }, client, paid), /offline/);
  assert.equal(await get(), undefined);
  await Promise.all([paid, paid].map(send));
  assert.equal((await get()).state, "paid");
  assert.equal((await get()).receipts.length, 1);
  const active = await get();
  assert.equal(await stillPaid(settings, client, active), true);
  const held = { graphql: { query: async () => ({ data: { ...(await query()).data,
    payment: { ...payment, refundStatus: "pending" } } }) } };
  assert.equal(await stillPaid(settings, held, active), false);
  assert.equal((await get()).state, "review");
  assert.equal(await stillPaid(settings, client, active), false);
  await Promise.all([refund, paid].map(send));
  assert.equal((await get()).state, "refunded");
  assert.equal((await get()).receipts.length, 2);
  await bucket.delete(key);
  await send(refund);
  await send(paid);
  assert.equal((await get()).state, "refunded");
});

test("Workers signs sandbox requests, rejects redirects and production responses before checkout", async t => {
  const { build } = await import("esbuild");
  const { generateKeyPairSync } = await import("node:crypto");
  const { Response } = await import("miniflare");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const bundle = await build({ entryPoints: ["worker/src/payments-test.mjs"], bundle: true,
    write: false, format: "esm", platform: "node", mainFields: ["module", "main"], conditions: ["import"], external: ["crypto", "node:crypto"] });
  let responseMode = "prod", calls = 0;
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: bundle.outputFiles[0].text, compatibilityDate: "2026-12-02",
    compatibilityFlags: ["nodejs_compat"], r2Buckets: ["REPORTS"],
    bindings: { ...env, WAFFO_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }),
      EV_SHA256: "a".repeat(64) },
    outboundService: req => {
      calls++;
      assert.equal(req.url, "https://api.waffo.ai/v1/graphql");
      assert.ok(req.headers.get("X-Signature"));
      if (responseMode === "redirect") return new Response(null, { status: 307, headers: { Location: "https://invalid.test" } });
      const data = { me: { id: "MER_2D5F8G3H1K4M6N9P0Q7R8S" }, onetimeProduct: { id: "ev", storeId, status: "active",
        prices: [{ currency: "USD", priceInfo: { amount: "19.00" } }] } };
      return new Response(JSON.stringify({ data }), { headers: { "x-waffo-environment": responseMode } });
    },
  }));
  t.after(() => mf.dispose());
  await (await mf.getR2Bucket("REPORTS")).put("test/STO_shop/files/" + "a".repeat(64), "fixture");
  for (const [mode, status] of [["prod", 503], ["redirect", 503], ["test", 204]]) {
    responseMode = mode;
    const res = await mf.dispatchFetch("https://test/check", { method: "POST",
      headers: { Authorization: "Bearer " + env.TEST_ACCESS } });
    assert.equal(res.status, status, calls + " " + await res.text());
  }
  assert.equal(calls, 3);
});

test("mail retries reuse the original invitation, never mail after a refund or double grant", async t => {
  const mf = new Miniflare(convertV4MiniflareOptions({ workers: [{ name: "test", script: "addEventListener('fetch',()=>{})",
    compatibilityDate: "2026-12-02", r2Buckets: ["REPORTS"] }] }));
  t.after(() => mf.dispose());
  const bucket = await mf.getR2Bucket("REPORTS");
  const settings = { ...env, REPORTS: bucket, RESEND_API_KEY: "mock-only" };
  const key = "test/STO_shop/orders/ORD_1";
  const get = async () => (await bucket.get(key)).json();
  await bucket.put("test/STO_shop/checkouts/" + id, JSON.stringify({ mode, storeId, buyerEmail, productId: "ev",
    currency: "USD", subtotal: "19.00", orderMerchantExternalId: id, file: "HotLens-EV.zip" }));
  const messages = [];
  const transport = async (_, path, job, token) => {
    messages.push([path, job.nonce, token]);
    if (messages.length === 1) throw Error("lost acknowledgement");
    return "accepted-once";
  };
  const send = e => settle(settings, client, e, transport);
  await assert.rejects(send(paid), /lost acknowledgement/);
  assert.equal((await get()).delivery.state, "pending");
  assert.equal((await send(paid)).status, 204);
  assert.deepEqual(messages[0], messages[1]);
  assert.equal((await get()).delivery.state, "accepted");
  assert.equal(JSON.stringify(await get()).includes(messages[0][2]), false);
  await send(paid);
  assert.equal(messages.length, 2);
  const redeem = () => worker.fetch(new Request("https://test/redeem", { method: "POST",
    headers: { Origin: "https://test", "Content-Length": "64" }, body: messages[0][2] }), settings);
  assert.equal((await redeem()).status, 204);
  assert.equal((await redeem()).status, 404);
  await bucket.delete(key);
  messages.length = 0;
  await assert.rejects(send(paid), /lost acknowledgement/);
  await send(refund);
  await send(paid);
  assert.equal((await get()).state, "refunded");
  assert.equal((await get()).delivery.state, "cancelled");
  assert.equal(messages.length, 1);
  assert.equal((await redeem()).status, 404);
});

test("sandbox mail transport uses fixed addresses and origin, fails closed and records provider acceptance", async t => {
  const { build } = await import("esbuild");
  const { Response } = await import("miniflare");
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      import { deliver } from "./worker/src/report-mail.mjs";
      export default { async fetch(req, env) {
        try {
          await deliver(env, "test/STO_shop/orders/ORD_1", async () => true);
          return new Response(null, { status: 204 });
        } catch { return new Response(null, { status: 503 }); }
      }};
    ` }, bundle: true, write: false, format: "esm", platform: "node",
  });
  const calls = [];
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: bundle.outputFiles[0].text, compatibilityDate: "2026-12-02",
    compatibilityFlags: ["nodejs_compat"], r2Buckets: ["REPORTS"],
    bindings: { ...env, RESEND_API_KEY: "fixture" },
    outboundService: async req => {
      calls.push([req.url, req.headers.get("Idempotency-Key"), await req.json()]);
      if (calls.length === 1) return new Response(null, { status: 429 });
      return new Response(JSON.stringify({ id: "fixture-accepted" }));
    },
  }));
  t.after(() => mf.dispose());
  const key = "test/STO_shop/orders/ORD_1";
  const bucket = await mf.getR2Bucket("REPORTS");
  const row = { mode, storeId, buyerEmail, orderId: order.id, orderMerchantExternalId: id, productId: "ev",
    file: "HotLens-EV.zip", state: "paid", delivery: { state: "pending", nonce: "n", created: Date.now() } };
  const request = async () => (await mf.dispatchFetch("https://untrusted.example/")).status;
  await bucket.put(key, JSON.stringify({ ...row, buyerEmail: "other@example.org" }));
  assert.equal(await request(), 503);
  assert.equal(calls.length, 0);
  await bucket.put(key, JSON.stringify(row));
  assert.equal(await request(), 503);
  assert.equal(await request(), 204);
  assert.equal(await request(), 204);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
  const [url, dedupe, email] = calls[0];
  assert.equal(url, "https://api.resend.com/emails");
  assert.equal(dedupe, key + "/n");
  assert.deepEqual(email.to, [buyerEmail]);
  assert.match(email.text, /https:\/\/hotlens-payments-test\.indie-utility-lab\.workers\.dev\/claim#[a-f0-9]{64}\n/);
  assert.equal((await (await bucket.get(key)).json()).delivery.receipt, "fixture-accepted");
});

test("audit detects missing events, verifies refunds and can only suspend access", async t => {
  const { auditCheckout } = await import("../worker/src/payment-audit.mjs");
  const mf = new Miniflare(convertV4MiniflareOptions({ workers: [{ name: "test", script: "addEventListener('fetch',()=>{})",
    compatibilityDate: "2026-12-02", r2Buckets: ["REPORTS"] }] }));
  t.after(() => mf.dispose());
  const bucket = await mf.getR2Bucket("REPORTS");
  const settings = { ...env, REPORTS: bucket, EV_SHA256: "a".repeat(64) };
  const key = "test/STO_shop/orders/ORD_1";
  const checkout = { mode, storeId, buyerEmail, productId: "ev", currency: "USD", subtotal: "19.00",
    orderMerchantExternalId: id, file: "HotLens-EV.zip", sha256: settings.EV_SHA256 };
  const data = { onetimeOrders: [order], payments: [{ ...payment }] };
  const row = { paymentId: payment.id, status: "succeeded", orderMerchantExternalId: id,
    pspAmountDetails: { currency: "USD", amount: price.total } };
  const audit = () => auditCheckout(settings, async (_, vars) => {
    if (vars.pay) {
      assert.equal(vars.pay, payment.id);
      return { refunds: [row] };
    }
    assert.deepEqual(vars, { id, store: storeId });
    return data;
  });
  assert.equal((await audit()).result, "no_checkout");
  await bucket.put("test/STO_shop/checkouts/" + id, JSON.stringify(checkout));
  assert.equal((await audit()).result, "missing_payment_event");
  assert.equal(await bucket.get(key), null);
  await settle(settings, client, paid);
  assert.equal((await audit()).result, "paid");
  data.payments.push(payment);
  assert.equal((await audit()).result, "ambiguous");
  data.payments.pop();
  data.payments[0].refundStatus = "refunded";
  assert.equal((await audit()).result, "missing_refund_event");
  assert.equal((await (await bucket.get(key)).json()).state, "review");
  data.payments[0].refundStatus = "none";
  assert.equal((await audit()).result, "review");
  await settle(settings, client, refund);
  data.payments[0].refundStatus = "refunded";
  const verified = await audit();
  assert.equal(verified.result, "refunded");
  assert.equal(JSON.stringify(verified).includes(buyerEmail), false);
  row.pspAmountDetails.amount = "1.00";
  assert.equal((await audit()).result, "refund_mismatch");
  data.payments = undefined;
  await assert.rejects(audit());
});

test("live order uses the final Waffo inbox only after independent event and order agreement",async t=>{
  const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:"live",script:"addEventListener('fetch',()=>{})",
    compatibilityDate:"2026-12-02",r2Buckets:["REPORTS"]}]}));
  t.after(()=>mf.dispose());
  const bucket=await mf.getR2Bucket("REPORTS");
  const settings={...env,WAFFO_MODE:"prod",EV_SHA256:"hash",LIVE_ACCESS:"a".repeat(64),REPORTS:bucket,RESEND_API_KEY:"mock"};
  const ref="hl-ev-prod-"+"a".repeat(32);
  const buyer="final@example.org";
  const record={mode:"prod",storeId,productId:"ev",buyerEmail:"initial@example.org",verified:true,orderMerchantExternalId:ref,
    currency:"USD",subtotal:"19.00",sha256:"hash",file:"HotLens-EV-Reporting-Guide-2026-12-21.zip"};
  await bucket.put("prod/STO_shop/checkouts/"+ref,JSON.stringify(record));
  const gateway={graphql:{query:async()=>({data:{me:{id:env.WAFFO_MERCHANT_ID},
    onetimeOrders:[{...order,buyerEmail:buyer,orderMerchantExternalId:ref}],payment:{...payment,orderMerchantExternalId:ref}}})}};
  const event={...paid,mode:"prod",data:{...paid.data,buyerEmail:buyer,orderMerchantExternalId:ref}};
  const messages=[];
  const send=e=>settle(settings,gateway,e,async(_,key,job,token,to)=>{messages.push(to);return "ok"});
  await assert.rejects(send({...event,data:{...event.data,buyerEmail:"wrong@example.org"}}));
  assert.deepEqual(messages,[]);
  assert.equal((await send(event)).status,204);
  assert.equal((await send(event)).status,204);
  assert.deepEqual(messages,[buyer]);
  const retry=()=>replaceDelivery(settings,order.id,"c".repeat(32),()=>true,async(_,key,job,token,to)=>{messages.push(to);return "replacement"});
  assert.equal(await retry(),true);
  assert.equal(await retry(),true);
  assert.deepEqual(messages,[buyer,buyer]);
  const back={...refund,mode:"prod",data:{...refund.data,buyerEmail:buyer,orderMerchantExternalId:ref}};
  await send(back);
  await send(event);
  assert.equal((await (await bucket.get("prod/STO_shop/orders/ORD_1")).json()).state,"refunded");
  assert.equal(await retry(),false);
  assert.deepEqual(messages,[buyer,buyer]);
});
