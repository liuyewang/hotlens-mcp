import test from "node:test";
import assert from "node:assert/strict";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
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
