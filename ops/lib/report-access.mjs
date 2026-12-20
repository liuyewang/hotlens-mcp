// Offline policy for one-time USD orders. No HTTP handler or storage.
// Bind the product, file and buyer from a trusted order lookup, never event metadata.
// Call only after SDK signature verification. Persist transitions atomically per order.
function present(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function cents(value) {
  if (typeof value !== "string" || !/^\d{1,10}(?:\.\d{1,2})?$/.test(value)) {
    throw new Error("Invalid USD amount");
  }
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function applyVerifiedEvent(order, event) {
  const data = event?.data;
  if (!present(event?.eventId) || !["test", "prod"].includes(order.mode) ||
      event.mode !== order.mode || !present(order.storeId) || event.storeId !== order.storeId ||
      !present(order.productId) || !present(order.file) ||
      order.currency !== "USD" || data?.currency !== order.currency ||
      !["orderId", "paymentId", "orderMerchantExternalId", "buyerEmail"]
        .every(key => present(order[key]) && data[key] === order[key])) {
    throw new Error("Unexpected payment scope");
  }

  if (event.eventType === "refund.succeeded" && data.refundStatus === "succeeded") {
    if (order.state === "refunded") return order;
    // A successful refund without a reliable full amount still suspends downloads.
    let state = "review";
    try {
      if (cents(data.refundedAmount) === cents(order.total) && cents(order.total) > 0) state = "refunded";
    } catch {
      // Keep access on hold until reconciliation.
    }
    return order.state === state ? order : { ...order, state };
  }

  if (event.eventType !== "order.completed" || data.orderStatus !== "completed" ||
      data.paymentStatus !== "succeeded" || cents(order.subtotal) <= 0 ||
      cents(data.subtotal) !== cents(order.subtotal) ||
      cents(data.chargedAmount) !== cents(order.total) ||
      cents(data.subtotal) + cents(data.taxAmount) !== cents(order.total)) {
    throw new Error("Expected a settled, undiscounted payment");
  }
  return order.state === "pending" ? { ...order, state: "paid" } : order;
}

// Pass the authenticated buyer and requested order/product, never a browser-supplied email.
export function reportFor(order, reader) {
  return order?.state === "paid" && present(order.file) &&
    ["orderId", "buyerEmail", "productId"].every(key => present(order[key]) && order[key] === reader?.[key])
    ? order.file : null;
}

// Initial binding only. Never overwrite an existing entitlement with a fresh pending row.
// Both provider reads must use the checkout's verified store and environment. The unique
// external order ID maps to the immutable checkout and its server-selected report.
export function bindReportOrder(checkout, order, payment) {
  const quote = order?.priceSnapshot;
  const charged = payment?.snapshotAmountDetails;
  if (!["test", "prod"].includes(checkout?.mode) ||
      !["storeId", "productId", "buyerEmail", "file", "orderMerchantExternalId"].every(k => present(checkout[k])) ||
      !present(order?.id) || !present(payment?.id) || payment.orderId !== order.id ||
      order.orderMerchantExternalId !== checkout.orderMerchantExternalId ||
      payment.orderMerchantExternalId !== checkout.orderMerchantExternalId ||
      order.buyerEmail !== checkout.buyerEmail || order.status !== "completed" || payment.status !== "succeeded" ||
      ![order.currency, quote?.currency, charged?.currency, checkout.currency].every(c => c === "USD") ||
      !["subtotal", "taxAmount", "total"].every(k => cents(quote[k]) === cents(charged[k])) ||
      cents(quote.subtotal) !== cents(checkout.subtotal) || cents(quote.subtotal) <= 0 ||
      cents(quote.subtotal) + cents(quote.taxAmount) !== cents(quote.total)) {
    throw new Error("Order and payment do not match checkout");
  }
  return {
    ...checkout, orderId: order.id, paymentId: payment.id, total: quote.total,
    state: payment.refundStatus === "none" ? "pending" : "review",
  };
}

// Compare an existing record with a newly bound provider snapshot. A stale read can
// never reactivate a held or refunded purchase. Clearing a hold requires review.
export function reconcileReportAccess(current, fresh) {
  const keys = ["mode", "storeId", "orderId", "paymentId", "orderMerchantExternalId",
    "buyerEmail", "productId", "file", "currency"];
  if (!keys.every(k => present(current[k]) && current[k] === fresh[k]) ||
      cents(current.subtotal) !== cents(fresh.subtotal) || cents(current.total) !== cents(fresh.total) ||
      !["pending", "review"].includes(fresh.state)) {
    throw new Error("Unexpected reconciliation snapshot");
  }
  if (fresh.state === "review" && ["pending", "paid"].includes(current.state)) {
    return { ...current, state: "review" };
  }
  return current;
}
