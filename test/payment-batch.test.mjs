import test from "node:test";
import assert from "node:assert/strict";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import worker from "../worker/src/payments-test.mjs";
import { auditBatch } from "../worker/src/payment-audit.mjs";

const ref = i => "hl-ev-test-" + String(i).padStart(32, "0");
const store = "STO_shop";
const prefix = "test/" + store + "/";
const env = { WAFFO_MODE: "test", WAFFO_STORE_ID: store, TEST_ORDER: ref(7),
  TEST_ACCESS: "a".repeat(64), EV_PRODUCT: "EV", EV_SHA256: "a".repeat(64) };

test("batch is private and rejects unscoped input before querying Waffo", async () => {
  const post = headers => worker.fetch(new Request("https://test/audit-batch", { method: "POST", headers }), env);
  assert.equal((await post({})).status, 404);
  assert.equal((await post({ Authorization: "Bearer " + env.TEST_ACCESS, "X-Audit-Cursor": "x".repeat(4097) })).status, 400);
  await assert.rejects(auditBatch({ ...env, WAFFO_MODE: "prod" }, () => {}));
});

test("checkout pages separate failures, missing events, absent orders and incomplete delivery", async t => {
  const mf = new Miniflare(convertV4MiniflareOptions({ workers: [{ name: "batch", script: "addEventListener('fetch',()=>{})",
    compatibilityDate: "2026-12-02", r2Buckets: ["REPORTS"] }] }));
  t.after(() => mf.dispose());
  const bucket = await mf.getR2Bucket("REPORTS");
  const settings = { ...env, REPORTS: bucket };
  const buyerEmail = "hello@hotlens.ai";
  const price = { currency: "USD", subtotal: "19.00", total: "19.00", taxAmount: "0.00" };
  const checkout = { mode: "test", storeId: store, productId: "EV", sha256: env.EV_SHA256,
    buyerEmail, file: "HotLens-EV.zip", currency: "USD", subtotal: "19.00" };
  const seen = [];
  const read = async (_, { id, store: scope }) => {
    assert.equal(scope, store);
    seen.push(id);
    if (id === ref(1)) throw Error("private error with buyer data");
    if (id === ref(2)) return { onetimeOrders: [], payments: [] };
    return {
      onetimeOrders: [{ id: "ORD_" + id, buyerEmail, orderMerchantExternalId: id,
        status: "completed", currency: "USD", priceSnapshot: price }],
      payments: [{ id: "PAY_" + id, orderId: "ORD_" + id, orderMerchantExternalId: id,
        status: "succeeded", refundStatus: "none", snapshotAmountDetails: price }],
    };
  };
  assert.equal((await auditBatch(settings, read)).scanned, 0);
  await bucket.put("test/STO_other/checkouts/" + ref(8), "{}");
  await bucket.put("prod/" + store + "/checkouts/" + ref(9), "{}");
  for (let i = 1; i <= 7; i++) {
    const row = { ...checkout, orderMerchantExternalId: ref(i) };
    await bucket.put(prefix + "checkouts/" + ref(i), JSON.stringify(row));
    if (i > 3) await bucket.put(prefix + "orders/ORD_" + ref(i), JSON.stringify({ ...row,
      orderId: "ORD_" + ref(i), paymentId: "PAY_" + ref(i), state: "paid", total: "19.00",
      receipts: ["order.completed/e"], delivery: { state: i === 4 ? "pending" : "accepted" } }));
  }
  const page = await auditBatch(settings, read);
  assert.equal(page.scanned, 5);
  assert.equal(page.attention.length, 4);
  assert.deepEqual(page.counts, { check_failed: 1, no_order_observed: 1, missing_payment_event: 1,
    delivery_pending: 1, paid_accepted: 1 });
  assert.ok(page.cursor);
  const last = await auditBatch(settings, read, page.cursor);
  assert.equal(last.scanned, 2);
  assert.equal(last.cursor, null);
  assert.equal(last.attention.length, 0);
  assert.deepEqual(seen, [1,2,3,4,5,6,7].map(ref));
  assert.doesNotMatch(JSON.stringify(page), /private error|hello@|hl-ev-test-/);
  assert.equal(await bucket.get(prefix + "orders/ORD_" + ref(3)), null);
});

test("operator summary follows all pages and rejects loops or lost exceptions", async () => {
  const { summarizePayments } = await import("../ops/audit-payments.mjs");
  const first = { scanned: 1, counts: { refunded: 1 }, attention: [], cursor: "next" };
  const last = { scanned: 1, counts: { check_failed: 1 },
    attention: [{ reason: "check_failed", suffix: "1234567890" }], cursor: null };
  const report = await summarizePayments(async cursor => cursor === "next" ? last : first);
  assert.deepEqual(report, { scanned: 2, counts: { refunded: 1, check_failed: 1 }, attention: last.attention });
  await assert.rejects(summarizePayments(async () => first), /Invalid audit page/);
  await assert.rejects(summarizePayments(async () => ({ ...last, attention: [] })), /Incomplete results/);
});
