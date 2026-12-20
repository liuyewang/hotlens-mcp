// Private sandbox only. No public checkout, production mode or user-defined products.
import { WaffoPancake, verifyWebhook } from "@waffo/pancake-ts";
import { applyVerifiedEvent, bindReportOrder, reconcileReportAccess } from "../../ops/lib/report-access.mjs";
import { issueReportInvite, redeemReportInvite, downloadReport } from "./report-download.mjs";
import { deliver, queueDelivery } from "./report-mail.mjs";
import { auditBatch, auditCheckout } from "./payment-audit.mjs";
import { claimPage } from "./report-claim.mjs";

const reply = (status, data) => new Response(data ? JSON.stringify(data) : null, {
  status, headers: { "Cache-Control": "private, no-store", "Content-Type": "application/json",
    "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" },
});
const prefix = env => "test/" + env.WAFFO_STORE_ID + "/";
const createOnly = { etagDoesNotMatch: "*" };
const productQuery = 'query ($id: String!) { me { id } onetimeProduct(id:$id) { id storeId status prices { currency priceInfo { amount } } } }';
const lookup = `query ($id:String!, $store:String!, $pay:String!) {
  me { id }
  onetimeOrders(storeId:$store,limit:2,offset:0,filter:{orderMerchantExternalId:{eq:$id}}) {
    id buyerEmail status currency orderMerchantExternalId priceSnapshot {subtotal taxAmount total currency}
  }
  payment(id:$pay) {id orderId orderMerchantExternalId status refundStatus snapshotAmountDetails{subtotal taxAmount total currency}}
}`;

function provider(env, diagnostic = {}) {
  diagnostic.stage = "client";
  return new WaffoPancake({
    merchantId: env.WAFFO_MERCHANT_ID, privateKey: env.WAFFO_PRIVATE_KEY,
    fetch: async (url, init) => {
      if (new URL(url).origin !== "https://api.waffo.ai") throw Error("origin");
      diagnostic.stage = "connect";
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      let r;
      try {
        r = await globalThis.fetch(url, { ...init, redirect: "manual", signal: controller.signal });
      } catch (e) {
        diagnostic.stage = e.name === "AbortError" ? "timeout" : e instanceof TypeError ? "transport" : "network";
        throw e;
      } finally { clearTimeout(timer); }
      if (!r.ok) throw Error("provider unavailable");
      diagnostic.stage = "environment-" + r.status;
      if (r.headers.get("x-waffo-environment") !== "test") throw Error("environment");
      diagnostic.stage = "response-" + r.status;
      return r;
    },
  });
}

async function read(client, env, query, variables) {
  const result = await client.graphql.query({ query, variables });
  if (result.errors?.length || result.data?.me?.id !== env.WAFFO_MERCHANT_ID) throw Error("lookup");
  return result.data;
}

async function checkout(env, client, dry) {
  const product = (await read(client, env, productQuery, { id: env.EV_PRODUCT })).onetimeProduct;
  if (product?.storeId !== env.WAFFO_STORE_ID || product.id !== env.EV_PRODUCT ||
      product.status !== "active" || !product.prices.some(p => p.currency === "USD" && p.priceInfo.amount === "19.00")) return reply(409);
  const file = "HotLens-China-EV-Preview-2026-12-17.zip";
  const sha256 = env.EV_SHA256;
  const asset = await env.REPORTS.head(prefix(env) + "files/" + sha256);
  if (!asset?.size || asset.size > 8388608) return reply(409);
  if (dry) return reply(204);
  const orderMerchantExternalId = env.TEST_ORDER;
  const params = { productId: product.id, currency: "USD", language: "en", buyerEmail: "hello@hotlens.ai",
    lockBuyerEmail: true, allowPromotionCodes: false, orderMerchantExternalId };
  const key = prefix(env) + "checkouts/" + orderMerchantExternalId;
  const row = { ...params, mode: "test", storeId: product.storeId, subtotal: "19.00", file, sha256 };
  // Reserve before calling Waffo. On an ambiguous response, reconcile manually.
  if (!await env.REPORTS.put(key, JSON.stringify(row), { onlyIf: createOnly })) return reply(409);
  const result = await client.checkout.anonymous.create(params, { idempotencyKey: orderMerchantExternalId });
  if (new URL(result.checkoutUrl).origin !== "https://pancake.waffo.ai") throw Error("cashier");
  return reply(201, { checkoutUrl: result.checkoutUrl });
}

// One R2 conditional write records both event receipt and access. CAS losers retry
// against the winning state, so a late payment cannot undo a refund.
export async function settle(env, client, event, mail) {
  if (event?.mode !== "test" || event.storeId !== env.WAFFO_STORE_ID) return reply(403);
  if (!["order.completed", "refund.succeeded"].includes(event.eventType)) return reply(204);
  const { orderMerchantExternalId: id, orderId, paymentId: pay } = event.data ?? {};
  if (typeof id !== "string" || !/^hl-ev-test-[a-f0-9]{32}$/.test(id)) return reply(204);
  if (!/^ORD_[a-zA-Z0-9_-]+$/.test(orderId) || !/^PAY_[a-zA-Z0-9_-]+$/.test(pay) ||
      typeof event.eventId !== "string" || !event.eventId.trim()) return reply(400);
  const bucket = env.REPORTS;
  const checkout = await (await bucket.get(prefix(env) + "checkouts/" + id))?.json();
  if (!checkout || checkout.orderMerchantExternalId !== id || checkout.mode !== "test" ||
      checkout.storeId !== env.WAFFO_STORE_ID || checkout.productId !== env.EV_PRODUCT) return reply(409);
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
  const fresh = bindReportOrder(checkout, snapshot.onetimeOrders[0], snapshot.payment);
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

async function endpoint(request, env) {
  const url = new URL(request.url);
  if (env.WAFFO_MODE !== "test" || !/^STO_[A-Za-z0-9]+$/.test(env.WAFFO_STORE_ID ?? "") ||
      !/^hl-ev-test-[a-f0-9]{32}$/.test(env.TEST_ORDER ?? "") || url.protocol !== "https:" || url.search) return reply(404);
  const path = url.pathname;
  if (path === "/claim") return claimPage(request);
  if (path === "/redeem") return redeemReportInvite(request, env);
  if (path === "/download") return downloadReport(request, env, order => stillPaid(env, provider(env), order));
  if (request.method !== "POST") return reply(404);
  if (path === "/webhook") {
    const sig = request.headers.get("X-Waffo-Signature");
    if (!sig || !request.body) return reply(400);
    const reader = request.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let raw = "", size = 0, event;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if ((size += value.length) > 131072) return reply(413);
        raw += decoder.decode(value, { stream: true });
      }
      event = verifyWebhook(raw + decoder.decode(), sig, { environment: "test" });
    } catch { return reply(400); }
    return settle(env, provider(env), event);
  }
  if (!/^[a-f0-9]{64}$/.test(env.TEST_ACCESS ?? "") ||
      request.headers.get("Authorization") !== "Bearer " + env.TEST_ACCESS) return reply(404);
  if (path === "/audit-batch") {
    const cursor = request.headers.get("X-Audit-Cursor") ?? undefined;
    if (cursor !== undefined && (!cursor || cursor.length > 4096)) return reply(400);
    const client = provider(env);
    return reply(200, await auditBatch(env, (query, vars) => read(client, env, query, vars), cursor));
  }
  if (path === "/audit") {
    const client = provider(env);
    return reply(200, await auditCheckout(env, (query, vars) => read(client, env, query, vars)));
  }
  if (path === "/check" || path === "/checkout") {
    const diagnostic = {};
    try {
      const client = provider(env, diagnostic);
      diagnostic.stage = "sign";
      return await checkout(env, client, path === "/check");
    } catch { return reply(503, diagnostic); }
  }
  const match = path.match(/^\/(status|invite)\/(ORD_[A-Za-z0-9_-]+)$/);
  if (!match) return reply(404);
  const order = await (await env.REPORTS.get(prefix(env) + "orders/" + match[2]))?.json();
  if (!order || order.orderMerchantExternalId !== env.TEST_ORDER || order.buyerEmail !== "hello@hotlens.ai") return reply(404);
  if (match[1] === "status") return reply(200, { state: order.state, events: order.receipts.length, delivery: order.delivery?.state });
  const invite = await issueReportInvite(env, match[2]);
  return invite ? reply(200, invite) : reply(409);
}

export default { async fetch(request, env) {
  try { return await endpoint(request, env); } catch { return reply(503); }
} };
