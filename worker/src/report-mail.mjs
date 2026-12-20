import { createHmac } from "node:crypto";
import { issueReportInvite } from "./report-download.mjs";

// Never construct a private link from an inbound Host header.
const claim = "https://hotlens-payments-test.indie-utility-lab.workers.dev/claim#";
const recipient = "hello@hotlens.ai";

export function queueDelivery(env, order) {
  if (order.state !== "paid" && order.delivery?.state === "pending") {
    return { ...order, delivery: { ...order.delivery, state: "cancelled" } };
  }
  if (env.WAFFO_MODE !== "test" || order.mode !== "test" || order.storeId !== env.WAFFO_STORE_ID ||
      order.orderMerchantExternalId !== env.TEST_ORDER || order.productId !== env.EV_PRODUCT ||
      order.buyerEmail !== recipient || order.state !== "paid" || !env.RESEND_API_KEY || order.delivery) return order;
  return { ...order, delivery: { state: "pending", nonce: crypto.randomUUID(), created: Date.now() } };
}

async function send(env, key, delivery, token) {
  const link = claim + token;
  const text = [
    "HotLens sandbox order · No real charge",
    "Your China EV Intelligence report for December 17, 2026 is ready.",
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
    body: JSON.stringify({ from: "HotLens <support@hotlens.ai>", to: [recipient],
      subject: "[Test] Your HotLens China EV report is ready", text }),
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
  if (env.WAFFO_MODE !== "test" || order.mode !== "test" || order.storeId !== env.WAFFO_STORE_ID ||
      order.orderMerchantExternalId !== env.TEST_ORDER || order.productId !== env.EV_PRODUCT ||
      order.buyerEmail !== recipient || !env.RESEND_API_KEY || !/^[a-f0-9]{64}$/.test(env.TEST_ACCESS ?? "")) {
    throw Error("Unexpected delivery settings");
  }
  const save = async delivery => {
    const result = await bucket.put(key, JSON.stringify({ ...order, delivery }),
      { onlyIf: { etagMatches: stored.etag } });
    if (!result) throw Error("Recheck delivery state");
  };
  if (Date.now() >= job.created + 15 * 60_000) return save({ ...job, state: "review" });
  if (!await recheck(order)) throw Error("Recheck payment");
  const token = createHmac("sha256", env.TEST_ACCESS).update("invite/v1/" + key + "/" + job.nonce).digest("hex");
  const invite = await issueReportInvite(env, order.orderId, { token, created: job.created });
  if (!invite) return save({ ...job, state: "review" });
  const receipt = await mail(env, key, job, invite.token);
  await save({ ...job, state: "accepted", receipt });
}
