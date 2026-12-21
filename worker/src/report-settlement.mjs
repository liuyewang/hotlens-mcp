import { matchesEdition } from "./report-editions.mjs";
import { validReference, validEmail } from "./report-mail.mjs";
import { applyVerifiedEvent, bindReportOrder, reconcileReportAccess } from "../../ops/lib/report-access.mjs";
import { deliver, queueDelivery } from "./report-mail.mjs";
const reply = (status, data) => new Response(data ? JSON.stringify(data) : null, {
  status, headers: { "Cache-Control": "private, no-store", "Content-Type": "application/json",
    "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" },
});
const prefix = env => env.WAFFO_MODE + "/" + env.WAFFO_STORE_ID + "/";
const createOnly = { etagDoesNotMatch: "*" };
const lookup = `query ($id:String!, $store:String!, $pay:String!) {
  me { id }
  onetimeOrders(storeId:$store,limit:2,offset:0,filter:{orderMerchantExternalId:{eq:$id}}) {
    id buyerEmail status currency orderMerchantExternalId priceSnapshot {subtotal taxAmount total currency}
  }
  payment(id:$pay) {id orderId orderMerchantExternalId status refundStatus snapshotAmountDetails{subtotal taxAmount total currency}}
}`;

async function read(client, env, query, variables) {
  const result = await client.graphql.query({ query, variables });
  if (result.errors?.length || result.data?.me?.id !== env.WAFFO_MERCHANT_ID) throw Error("lookup");
  return result.data;
}

// One R2 conditional write records both event receipt and access. CAS losers retry
// against the winning state, so a late payment cannot undo a refund.
export async function settle(env, client, event, mail) {
  if (!["prod","test"].includes(env.WAFFO_MODE) || event?.mode !== env.WAFFO_MODE || event.storeId !== env.WAFFO_STORE_ID) return reply(403);
  if (!["order.completed", "refund.succeeded"].includes(event.eventType)) return reply(204);
  const { orderMerchantExternalId: id, orderId, paymentId: pay } = event.data ?? {};
  if (typeof id !== "string" || !validReference(env,id)) return reply(204);
  if (!/^ORD_[a-zA-Z0-9_-]+$/.test(orderId) || !/^PAY_[a-zA-Z0-9_-]+$/.test(pay) ||
      typeof event.eventId !== "string" || !event.eventId.trim()) return reply(400);
  const bucket = env.REPORTS;
  const checkout = await (await bucket.get(prefix(env) + "checkouts/" + id))?.json();
  if (!checkout || checkout.orderMerchantExternalId !== id || checkout.mode !== env.WAFFO_MODE ||
      checkout.storeId !== env.WAFFO_STORE_ID || checkout.productId !== env.EV_PRODUCT || (env.WAFFO_MODE === "prod" && (!checkout.verified || !matchesEdition(env,checkout) || checkout.subtotal !== "19.00"))) return reply(409);
  const key = prefix(env) + "orders/" + orderId;
  async function acknowledge(row) {
    if (row.state === "paid" && row.delivery?.state === "pending") {
      await deliver(env, key, order => stillPaid(env, client, order), mail);
    }
    return reply(204);
  }
  const receipt = event.eventType + "/" + event.eventId;
  const snapshot = await read(client, env, lookup, { id, pay, store: checkout.storeId });
  if (snapshot.onetimeOrders?.length !== 1) return reply(503);
  // The hosted cashier may allow edits despite lockBuyerEmail. Never accept a
  // recipient from the browser or the notification alone. Later changes fail reconciliation.
  const final = snapshot.onetimeOrders[0];
  if (env.WAFFO_MODE === "prod" && (!validEmail(final.buyerEmail) || final.buyerEmail !== event.data.buyerEmail))
    throw Error("Unconfirmed cashier email");
  const binding = env.WAFFO_MODE === "prod" ? { ...checkout, buyerEmail:final.buyerEmail } : checkout;
  const fresh = bindReportOrder(binding, final, snapshot.payment);
  for (let n = 0; n < 4; n++) {
    const obj = await bucket.get(key);
    const old = await obj?.json();
    const base = old ? reconcileReportAccess(old, fresh) : fresh;
    const receipts = base.receipts ?? [];
    const duplicate = receipts.includes(receipt);
    if (duplicate && base === old) return acknowledge(base);
    const next = duplicate ? base : applyVerifiedEvent(base, event);
    const row = queueDelivery(env, { ...next, receipts: duplicate ? receipts : [...receipts, receipt] });
    const onlyIf = obj ? { etagMatches: obj.etag } : createOnly;
    if (await bucket.put(key, JSON.stringify(row), { onlyIf })) return acknowledge(row);
  }
  return reply(503);
}

// Only query after validating the session and entitlement. A pending refund blocks
// even a previously issued session before the final refund webhook arrives.
export async function stillPaid(env, client, order) {
  const key = prefix(env) + "orders/" + order.orderId;
  const snapshot = await read(client, env, lookup, {
    id: order.orderMerchantExternalId, pay: order.paymentId, store: env.WAFFO_STORE_ID,
  });
  if (snapshot.onetimeOrders?.length !== 1) return false;
  const fresh = bindReportOrder(order, snapshot.onetimeOrders[0], snapshot.payment);
  const obj = await env.REPORTS.get(key);
  if (!obj) return false;
  const current = await obj.json();
  const reconciled = reconcileReportAccess(current, fresh);
  const next = reconciled === current ? current : queueDelivery(env, reconciled);
  if (next !== current) {
    await env.REPORTS.put(key, JSON.stringify(next), { onlyIf: { etagMatches: obj.etag } });
  }
  return next.state === "paid" && current.sha256 === order.sha256;
}
