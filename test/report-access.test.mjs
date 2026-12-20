import test from "node:test";
import assert from "node:assert/strict";
import { applyVerifiedEvent, bindReportOrder, reconcileReportAccess, reportFor } from "../ops/lib/report-access.mjs";

const order = {
  mode: "test", storeId: "shop", orderId: "order", paymentId: "payment",
  buyerEmail: "reader@example.org", orderMerchantExternalId: "checkout",
  productId: "ev", file: "ev.zip", currency: "USD", subtotal: "19.00",
  total: "20.52", state: "pending",
};
const paid = {
  mode: "test", storeId: "shop", eventType: "order.completed", eventId: "payment",
  data: {
    orderId: "order", paymentId: "payment", orderStatus: "completed", paymentStatus: "succeeded",
    buyerEmail: order.buyerEmail, orderMerchantExternalId: "checkout", currency: "USD",
    chargedAmount: "20.52", subtotal: "19.00", taxAmount: "1.52",
    productName: "Untrusted name", orderMetadata: { file: "other.zip" },
  },
};
const refund = {
  ...paid, eventType: "refund.succeeded", eventId: "refund",
  data: { ...paid.data, refundStatus: "succeeded", refundedAmount: "20.52" },
};
const reader = { buyerEmail: order.buyerEmail, orderId: "order", productId: "ev" };

test("one verified payment unlocks only the bound order, buyer and report", () => {
  assert.equal(reportFor(order, reader), null);
  const active = applyVerifiedEvent(order, paid);
  assert.equal(reportFor(active, reader), "ev.zip");
  for (const key of Object.keys(reader)) assert.equal(reportFor(active, { ...reader, [key]: "other" }), null);
  assert.equal(applyVerifiedEvent(active, paid), active);
  assert.equal(applyVerifiedEvent(active, { ...paid, eventId: "redelivery" }), active);
});

test("refund always stops downloads, including reordered events and incomplete refunds", () => {
  for (const initial of [order, applyVerifiedEvent(order, paid)]) {
    for (const amount of ["20.52", "1.00", undefined]) {
      const event = { ...refund, data: { ...refund.data, refundedAmount: amount } };
      const stopped = applyVerifiedEvent(initial, event);
      assert.equal(stopped.state, amount === "20.52" ? "refunded" : "review");
      assert.equal(reportFor(stopped, reader), null);
      assert.equal(applyVerifiedEvent(stopped, event), stopped);
      assert.equal(applyVerifiedEvent(stopped, paid), stopped);
    }
  }
});

test("checkout, failed payment, wrong scope and mismatched or missing fields cannot unlock", () => {
  for (const patch of [{ eventType: "checkout.completed" }, { eventType: "payment.failed" },
    { mode: "prod" }, { storeId: "other" }, { eventId: "" }, { data: null }]) {
    assert.throws(() => applyVerifiedEvent(order, { ...paid, ...patch }));
  }
  for (const [key, value] of Object.entries({
    buyerEmail: "other@example.org", orderId: "other", paymentId: "other", orderMerchantExternalId: "other",
    currency: "EUR", chargedAmount: "9.00", subtotal: "9.00", taxAmount: "-0.01",
    paymentStatus: "failed", orderStatus: "pending",
  })) {
    for (const bad of [value, undefined]) {
      assert.throws(() => applyVerifiedEvent(order, { ...paid, data: { ...paid.data, [key]: bad } }));
    }
  }
  assert.throws(() => applyVerifiedEvent(order, { ...paid, data: { ...paid.data, taxAmount: "0" } }));
  assert.equal(reportFor({ state: "paid", file: "ev.zip" }, {}), null);
});

test("bind a server checkout to matching Waffo order and payment records before delivery", () => {
  const checkout = {
    mode: "test", storeId: "shop", productId: "ev", buyerEmail: reader.buyerEmail,
    orderMerchantExternalId: "checkout", currency: "USD", subtotal: "19.00", file: "ev.zip",
  };
  const amount = { currency: "USD", subtotal: "19.00", taxAmount: "1.52", total: "20.52" };
  const receipt = {
    id: "order", buyerEmail: reader.buyerEmail, orderMerchantExternalId: "checkout",
    currency: "USD", status: "completed", priceSnapshot: amount,
  };
  const payment = {
    id: "payment", orderId: "order", orderMerchantExternalId: "checkout",
    status: "succeeded", refundStatus: "none", snapshotAmountDetails: amount,
  };
  const bind = (o, p) => bindReportOrder(checkout, { ...receipt, ...o }, { ...payment, ...p });
  assert.deepEqual(bind(), order);
  assert.equal(reportFor(applyVerifiedEvent(bind(), paid), reader), "ev.zip");
  for (const mismatch of [{ orderId: "different" }, { orderMerchantExternalId: "another" },
    { id: "" }, { status: "failed" }, { snapshotAmountDetails: { ...amount, total: "9.00" } }]) {
    assert.throws(() => bind({}, mismatch));
  }
  for (const mismatch of [{ buyerEmail: "other@example.org" }, { orderMerchantExternalId: "" },
    { currency: "EUR" }, { status: "pending" }, { priceSnapshot: { ...amount, subtotal: "9.00" } }]) {
    assert.throws(() => bind(mismatch));
  }
  const active = applyVerifiedEvent(bind(), paid);
  assert.equal(reconcileReportAccess(active, bind()), active);
  assert.throws(() => reconcileReportAccess(active, bind({}, { id: "another" })));
  const revoked = applyVerifiedEvent(active, refund);
  assert.equal(reconcileReportAccess(revoked, bind()), revoked);
  // Recovery from a fresh provider read must not reissue a file during a refund.
  for (const refundStatus of ["pending", "succeeded", undefined]) {
    const fresh = bind({}, { refundStatus });
    assert.equal(reportFor(applyVerifiedEvent(fresh, paid), reader), null);
    const held = reconcileReportAccess(active, fresh);
    assert.equal(reportFor(held, reader), null);
    assert.equal(reconcileReportAccess(held, bind()), held);
    assert.equal(applyVerifiedEvent(held, paid), held);
    assert.equal(applyVerifiedEvent(held, refund).state, "refunded");
  }
});
