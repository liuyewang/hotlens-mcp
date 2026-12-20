import test from "node:test";
import assert from "node:assert/strict";
import { applyVerifiedEvent, reportFor } from "../ops/lib/report-access.mjs";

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
