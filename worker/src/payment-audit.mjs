import { matchesEdition } from "./report-editions.mjs";
import { bindReportOrder, reconcileReportAccess } from "../../ops/lib/report-access.mjs";
import { queueDelivery, validReference, validEmail } from "./report-mail.mjs";

const transactions = `query ($id:String!, $store:String!) {
  me { id }
  onetimeOrders(storeId:$store,limit:2,offset:0,filter:{orderMerchantExternalId:{eq:$id}}) {
    id buyerEmail status currency orderMerchantExternalId priceSnapshot {subtotal taxAmount total currency}
  }
  payments(limit:2,offset:0,filter:{orderMerchantExternalId:{eq:$id}}) {
    id orderId orderMerchantExternalId status refundStatus snapshotAmountDetails{subtotal taxAmount total currency}
  }
}`;
const reversals = `query ($pay:String!) {
  me { id }
  refunds(limit:2,offset:0,filter:{paymentId:{eq:$pay}}) {
    paymentId orderMerchantExternalId status pspAmountDetails { amount currency }
  }
}`;

// This audit never grants access, synthesizes a webhook, sends mail or retries a charge.
// Use the preallocated merchant reference even if no webhook supplied a Waffo order ID.
export async function auditCheckout(env, read) {
  return auditReference(env, read, env.TEST_ORDER);
}

async function auditReference(env, read, id) {
  const { REPORTS: bucket, WAFFO_STORE_ID: store } = env;
  const prefix = env.WAFFO_MODE + "/" + store + "/";
  const checkout = await (await bucket.get(prefix + "checkouts/" + id))?.json();
  if (!checkout) return { result: "no_checkout" };
  if (!validReference(env,id) || checkout.mode !== env.WAFFO_MODE || checkout.storeId !== store ||
      checkout.productId !== env.EV_PRODUCT || checkout.orderMerchantExternalId !== id ||
      (env.WAFFO_MODE === "prod" ? !checkout.verified || !validEmail(checkout.buyerEmail) : checkout.buyerEmail !== "hello@hotlens.ai") || checkout.subtotal !== "19.00" ||
      !matchesEdition(env,checkout)) throw Error("Checkout mismatch");
  const { onetimeOrders, payments } = await read(transactions, { id, store });
  if (!Array.isArray(onetimeOrders) || !Array.isArray(payments)) throw Error("Incomplete response");
  if (!onetimeOrders.length && !payments.length) return { result: "no_order_observed" };
  if (onetimeOrders.length > 1 || payments.length > 1) return { result: "ambiguous" };
  const [order] = onetimeOrders, [payment] = payments;
  if (!order || order.status !== "completed" || payment?.status !== "succeeded") {
    return { result: payment?.status === "succeeded" || order?.status === "completed" ? "inconsistent" : "unsettled" };
  }
  const fresh = bindReportOrder(env.WAFFO_MODE === "prod" ? {...checkout,buyerEmail:order.buyerEmail} : checkout, order, payment);
  if (!/^ORD_[A-Za-z0-9_-]+$/.test(order.id) || !/^PAY_[A-Za-z0-9_-]+$/.test(payment.id)) throw Error("Invalid order");
  const key = prefix + "orders/" + order.id;
  const obj = await bucket.get(key);
  if (!obj) return { result: "missing_payment_event" };
  const current = await obj.json();
  if (current.sha256 !== checkout.sha256 || !Array.isArray(current.receipts)) throw Error("Invalid entitlement");
  const next = reconcileReportAccess(current, fresh);
  if (next !== current) {
    const held = await bucket.put(key, JSON.stringify(queueDelivery(env, next)), { onlyIf: { etagMatches: obj.etag } });
    if (!held) throw Error("Order changed during reconciliation");
  }
  const received = type => next.receipts.some(receipt => receipt.startsWith(type + "/"));
  if (!received("order.completed")) return { result: "missing_payment_event" };
  if (payment.refundStatus === "refunded") {
    const { refunds } = await read(reversals, { pay: payment.id });
    if (!Array.isArray(refunds)) throw Error("Incomplete refunds");
    const [refund] = refunds;
    if (refunds.length !== 1 || refund.status !== "succeeded" || refund.paymentId !== payment.id ||
        refund.orderMerchantExternalId !== id || refund.pspAmountDetails?.currency !== "USD" ||
        refund.pspAmountDetails.amount !== fresh.total) return { result: "refund_mismatch" };
    if (!received("refund.succeeded")) return { result: "missing_refund_event" };
    return { result: next.state === "refunded" ? "refunded" : "review" };
  }
  if (payment.refundStatus !== "none" || next.state !== "paid" || received("refund.succeeded")) return { result: "review" };
  return { result: "paid", delivery: next.delivery?.state ?? "not_queued" };
}

// Keep each page below the Worker subrequest budget, including a second query
// for every refund and a conditional hold for each outstanding entitlement.
export async function auditBatch(env, read, cursor) {
  if (!["test","prod"].includes(env.WAFFO_MODE) || !/^STO_[A-Za-z0-9]+$/.test(env.WAFFO_STORE_ID)) throw Error("Invalid scope");
  const prefix = env.WAFFO_MODE + "/" + env.WAFFO_STORE_ID + "/checkouts/";
  const page = await env.REPORTS.list({ prefix, limit: 5, cursor });
  if (page.truncated && (!page.cursor || page.cursor === cursor)) throw Error("Invalid continuation");
  const counts = {}, attention = [];
  for (const item of page.objects) {
    const id = item.key.slice(prefix.length);
    let reason = "check_failed";
    if (item.key.startsWith(prefix) && validReference(env,id)) {
      try {
        const { result, delivery } = await auditReference(env, read, id);
        if (result !== "paid") reason = result;
        else if (delivery === "accepted") reason = "paid_accepted";
        else if (["pending", "cancelled", "not_queued", "review"].includes(delivery)) reason = "delivery_" + delivery;
      } catch {
        // No provider error bodies, order identifiers or buyer data in the response.
      }
    }
    counts[reason] = (counts[reason] ?? 0) + 1;
    if (!["paid_accepted", "refunded"].includes(reason)) {
      attention.push({ suffix: validReference(env,id) ? id.slice(-10) : null, reason });
    }
  }
  return { scanned: page.objects.length, counts, attention, cursor: page.truncated ? page.cursor : null };
}
