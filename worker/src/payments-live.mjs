import { invite, purchasePage, startOrder, prefix, sendText } from "./report-purchase.mjs";
import { settle, stillPaid } from "./report-settlement.mjs";
import { liveOrigin, replaceDelivery } from "./report-mail.mjs";
import { auditBatch } from "./payment-audit.mjs";
import { claimPage } from "./report-claim.mjs";
import { redeemReportInvite, downloadReport } from "./report-download.mjs";
import { WaffoPancake, verifyWebhook } from "@waffo/pancake-ts";
import { createHash, timingSafeEqual } from "node:crypto";

const digest = value => createHash("sha256").update(value).digest("hex");
const shop = "b9fc881d179a07fb57de24fa254018ae2570fbde68d7c17e5a27453e6409ef39";
const query = `query($store:String!){
  me { id }
  onetimeProducts(storeId:$store,limit:10,offset:0) {
    id name status prices {currency priceInfo {amount taxCategory}}
  }
}`;

function provider(env, transport = (url, init) => globalThis.fetch(url, init), probe = {}) {
  if (env.WAFFO_MODE !== "prod" || digest(env.WAFFO_STORE_ID ?? "") !== shop ||
      !env.WAFFO_MERCHANT_ID || !env.WAFFO_PRIVATE_KEY) throw Error("scope");
  probe.stage = "sign";
  return new WaffoPancake({
    merchantId: env.WAFFO_MERCHANT_ID, privateKey: env.WAFFO_PRIVATE_KEY,
    fetch: async (url, init) => {
      if (new URL(url).origin !== "https://api.waffo.ai") throw Error("origin");
      probe.stage = "connect";
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      let res;
      try {
        res = await transport(url, { ...init, redirect: "manual", signal: controller.signal });
      } finally { clearTimeout(timer); }
      probe.stage = "response-" + res.status;
      if (!res.ok || res.headers.get("x-waffo-environment") !== "prod") throw Error("environment");
      return res;
    },
  });
}

async function read(env,client,query,variables) {
  const {data,errors} = await client.graphql.query({query,variables});
  if (errors?.length || data?.me?.id !== env.WAFFO_MERCHANT_ID) throw Error("scope");
  return data;
}

export async function inspect(env,client) {
  const {onetimeProducts:products} = await read(env,client,query,{store:env.WAFFO_STORE_ID});
  const product = products.find(p => p.id === env.EV_PRODUCT);
  const usd = product?.prices.find(p => p.currency === "USD");
  const file = await env.REPORTS.get(prefix(env)+"files/"+env.EV_SHA256);
  const intact = !!file && file.size < 8388608 && digest(new Uint8Array(await file.arrayBuffer())) === env.EV_SHA256;
  const ready = intact && product?.name === "China EV Intelligence — December 21, 2026" && !!env.RESEND_API_KEY && product?.status === "active" &&
    product.prices.length === 1 && usd?.priceInfo.amount === "19.00" && usd.priceInfo.taxCategory === "digital_goods";
  return {checkout: ready && env.SALES === "open", ready, intact, productsOnFirstPage:products.length};
}

const reply = (status, body) => new Response(body ? JSON.stringify(body) : null, {
  status,headers:{"Cache-Control":"no-store","Content-Type":"application/json","Referrer-Policy":"no-referrer"}
});

async function webhook(request,env,client) {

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
      event = verifyWebhook(raw + decoder.decode(), sig, { environment: "prod" });
    } catch { return reply(400); }
        return settle(env,client,event);
}

// Called by the existing daily statistics job through a dedicated RPC binding.
// No payment credentials, addresses or order identifiers leave this Worker.
export async function reconcilePage(env) {
  let alert = false;
  try {
    const client = provider(env);
    const key = "ops/audit-cursor";
    const cursor = await (await env.REPORTS.get(key))?.text();
    const result = await auditBatch(env,(q,v)=>read(env,client,q,v),cursor || undefined);
    alert = result.attention.some(item=>!["no_order_observed","unsettled"].includes(item.reason));
    await env.REPORTS.put(key,result.cursor || "");
  } catch { alert = true; }
  if (alert) await notify(env);
  return !alert;
}

function notify(env) {
  const slot = Math.floor(Date.now()/3600000);
  return sendText(env,"support@hotlens.ai","HotLens payment needs review",
    "Check HotLens production webhook history and the private order audit. Do not charge again.","live-alert-"+slot);
}

async function route(request, env, probe) {
  const url = new URL(request.url);
  const path = url.pathname;
  const post = request.method === "POST";
  const auth = request.headers.get("Authorization") || "";
  const admin = post && /^[a-f0-9]{64}$/.test(env.LIVE_ACCESS ?? "") &&
    timingSafeEqual(Buffer.from(digest(auth)),Buffer.from(digest("Bearer "+env.LIVE_ACCESS)));
  if (url.protocol !== "https:" || url.search || (url.origin !== liveOrigin && path !== "/check")) return reply(404);
  if (path === "/check" && !admin) return reply(404);
  const client = provider(env,undefined,probe);
  if (admin && path === "/replace") {
    const orderId = request.headers.get("X-Order-ID");
    const action = request.headers.get("X-Action-ID");
    const sent = await replaceDelivery(env,orderId,action,order=>stillPaid(env,client,order));
    return reply(sent ? 204 : 422);
  }
  if (admin && path === "/check") return reply(200,await inspect(env,client));
  if (admin && path === "/audit") return reply(200,await auditBatch(env,
    (q,v)=>read(env,client,q,v),request.headers.get("X-Audit-Cursor") || undefined));
  if (post && path === "/webhook") return webhook(request,env,client);
  if (path === "/claim") return claimPage(request);
  if (path === "/redeem") return redeemReportInvite(request,env);
  if (path === "/download") return downloadReport(request,env,order=>stillPaid(env,client,order));
  if (env.SALES !== "open" && !admin) return reply(404);
  if (request.method === "GET" && ["/buy","/confirm"].includes(path)) return purchasePage(path === "/confirm");
  if (!post || !["/verify","/checkout"].includes(path)) return reply(404);
  if (!admin && request.headers.get("Origin") !== liveOrigin) return reply(403);
  if (!(Number(request.headers.get("Content-Length")) > 0 && Number(request.headers.get("Content-Length")) <= 254)) return reply(400);
  const body = await request.text();
  if (path === "/verify") {
    if (admin && body !== "hello@hotlens.ai") return reply(403);
    if (!env.EV_PRODUCT || !env.RESEND_API_KEY) return reply(503);
    return reply(await invite(env,body,request.headers.get("CF-Connecting-IP")));
  }
  if (!(await inspect(env,client)).ready) return reply(503);
  const checkoutUrl = await startOrder(env,client,body);
  return checkoutUrl ? reply(201,{checkoutUrl}) : reply(410);
}

export default {
  async fetch(request,env,ctx) {
    const probe = {stage:"scope"};
    try {
      const response = await route(request,env,probe);
      if (response.status >= 500 || response.status === 409) throw Error("Check required");
      return response;
    } catch {
      if (env.RESEND_API_KEY && ctx && new URL(request.url).pathname === "/webhook") {
        ctx.waitUntil(notify(env));
      }
      return reply(503,request.headers.get("Authorization") === "Bearer "+env.LIVE_ACCESS && env.LIVE_ACCESS ? probe : null);
    }
  },
};
