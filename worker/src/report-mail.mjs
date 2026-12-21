import { matchesEdition } from "./report-editions.mjs";
import { createHmac } from "node:crypto";
import { issueReportInvite } from "./report-download.mjs";

// Never construct a private link from an inbound Host header.
const claim = "https://hotlens-payments-test.indie-utility-lab.workers.dev/claim#";
const recipient = "hello@hotlens.ai";

export const liveOrigin = "https://hotlens-payments-live.indie-utility-lab.workers.dev";
export function validReference(env,id) {
  return env.WAFFO_MODE === "prod" ? /^hl-ev-prod-[a-f0-9]{32}$/.test(id) :
    env.WAFFO_MODE === "test" && /^hl-ev-test-[a-f0-9]{32}$/.test(id);
}

export function validEmail(email) {
  return typeof email === "string" && email.length <= 254 &&
    /^[a-z0-9_+%-]+(?:[.][a-z0-9_+%-]+)*@[a-z0-9-]+(?:[.][a-z0-9-]+)*[.][a-z]{2,63}$/i.test(email);
}

function allowed(env,order) {
  if (order.mode !== env.WAFFO_MODE || order.storeId !== env.WAFFO_STORE_ID ||
      order.productId !== env.EV_PRODUCT || !env.RESEND_API_KEY) return false;
  if (order.mode === "test") return order.orderMerchantExternalId === env.TEST_ORDER && order.buyerEmail === recipient;
  return order.mode === "prod" && order.verified === true && validReference(env,order.orderMerchantExternalId) &&
    validEmail(order.buyerEmail) && matchesEdition(env,order) && order.subtotal === "19.00";
}

export function queueDelivery(env, order) {
  if (order.state !== "paid" && order.delivery?.state === "pending") {
    return { ...order, delivery: { ...order.delivery, state: "cancelled" } };
  }
  if (!allowed(env,order) || order.state !== "paid" || order.delivery) return order;
  return { ...order, delivery: { state: "pending", nonce: crypto.randomUUID(), created: Date.now() } };
}

async function send(env, key, delivery, token, buyer) {
  const live = env.WAFFO_MODE === "prod";
  const link = (live ? liveOrigin + "/claim#" : claim) + token;
  const text = [
    live ? "HotLens · One-time purchase · Full refund within 7 days" : "HotLens sandbox order · No real charge",
    "Your China EV Intelligence report is ready.",
    "The ZIP includes the five-page PDF and the CSV source sheet.",
    "Open this private link, then confirm to claim your report. It expires 30 minutes after issue.",
    link,
    "Please keep the link private. For a replacement or refund, contact support@hotlens.ai.",
  ].join("\n\n");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(6000),
    headers: {
      Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json",
      "Idempotency-Key": key + "/" + delivery.nonce,
    },
    body: JSON.stringify({ from: "HotLens <support@hotlens.ai>", to: [live ? buyer : recipient],
      subject: live ? "Your HotLens China EV report is ready" : "[Test] Your HotLens China EV report is ready", text }),
  });
  if (!res.ok) throw Error("Email not accepted");
  const { id } = await res.json();
  if (typeof id !== "string" || !id.trim()) throw Error("Missing email receipt");
  return id;
}

// The pending job is committed in the same object as the paid event. If the
// provider accepts mail but the CAS fails, replay the same request, never a new link.
export async function deliver(env, key, recheck, mail = send) {
  const bucket = env.REPORTS;
  const stored = await bucket.get(key);
  const order = await stored?.json();
  const job = order?.delivery;
  if (job?.state !== "pending" || order.state !== "paid") return;
  const secret = env.WAFFO_MODE === "prod" ? env.LIVE_ACCESS : env.TEST_ACCESS;
  if (!allowed(env,order) || !/^[a-f0-9]{64}$/.test(secret ?? "")) {
    throw Error("Unexpected delivery settings");
  }
  const save = async delivery => {
    const result = await bucket.put(key, JSON.stringify({ ...order, delivery }),
      { onlyIf: { etagMatches: stored.etag } });
    if (!result) throw Error("Recheck delivery state");
  };
  if (Date.now() >= job.created + 15 * 60_000) return save({ ...job, state: "review" });
  if (!await recheck(order)) throw Error("Recheck payment");
  const token = createHmac("sha256", secret).update("invite/v1/" + key + "/" + job.nonce).digest("hex");
  const invite = await issueReportInvite(env, order.orderId, { token, created: job.created });
  if (!invite) return save({ ...job, state: "review" });
  const receipt = await mail(env, key, job, invite.token, order.buyerEmail);
  await save({ ...job, state: "accepted", receipt });
}

// Explicit support action. Revalidate before reserving and again before sending.
// Never accept a replacement address. Replaying an action cannot issue a second link.
export async function replaceDelivery(env, orderId, action, recheck, mail) {
  if (env.WAFFO_MODE !== "prod" || !/^ORD_[a-zA-Z0-9_-]+$/.test(orderId) ||
      !/^[0-9a-f]{32}$/.test(action)) return false;
  const key = "prod/" + env.WAFFO_STORE_ID + "/orders/" + orderId;
  const object = await env.REPORTS.get(key);
  const order = await object?.json();
  if (!order || order.orderId !== orderId || !allowed(env,order) || order.state !== "paid" ||
      !await recheck(order)) return false;
  const old = order.delivery;
  if (old?.action !== action) {
    if (old?.state === "pending" && Date.now() - old.created < 900000) return false;
    if ((order.replacements ?? []).includes(action)) return false;
    const next = {...order,replacements:[...(order.replacements ?? []),action],
      delivery:{state:"pending",action,nonce:crypto.randomUUID(),created:Date.now()}};
    if (!await env.REPORTS.put(key,JSON.stringify(next),{onlyIf:{etagMatches:object.etag}})) return false;
  }
  await deliver(env,key,recheck,mail);
  const saved = await (await env.REPORTS.get(key)).json();
  return saved.delivery?.action === action && saved.delivery.state === "accepted";
}
