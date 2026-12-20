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
