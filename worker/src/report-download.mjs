import { reportFor } from "../../ops/lib/report-access.mjs";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
const empty = status => new Response(null, { status, headers });

const hex = bytes => Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");
const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const tokenDigest = value => sha256(new TextEncoder().encode(value));
const orderIdValid = id => typeof id === "string" && /^ORD_[a-zA-Z0-9_-]+$/.test(id);
const current = row => Number.isSafeInteger(row?.expiresAt) && row.expiresAt > Date.now();

async function sha256(bytes) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

function scope(env) {
  const { WAFFO_MODE: mode, WAFFO_STORE_ID: store } = env;
  if (!["test", "prod"].includes(mode) || !store || !/^[a-zA-Z0-9_-]+$/.test(store)) {
    throw new Error("Missing payment settings");
  }
  return mode + "/" + store + "/";
}

async function loadOrder(env, id) {
  if (!orderIdValid(id)) return null;
  const obj = await env.REPORTS.get(scope(env) + "orders/" + id);
  const order = await obj?.json();
  return order?.mode === env.WAFFO_MODE && order.storeId === env.WAFFO_STORE_ID &&
    order.orderId === id ? order : null;
}

// Internal mail job only. Send the returned token to the recorded buyer, never to an
// address supplied by an HTTP request. Do not log or return the token to checkout.
export async function issueReportInvite(env, orderId, delivery) {
  const order = await loadOrder(env, orderId);
  if (!order || !reportFor(order, order)) return null;
  const { buyerEmail, productId } = order;
  const token = delivery?.token ?? randomToken();
  const key = scope(env) + "invites/" + await tokenDigest(token);
  const invite = { orderId, buyerEmail, productId, expiresAt: (delivery?.created ?? Date.now()) + 30 * 60_000 };
  const saved = await env.REPORTS.put(key, JSON.stringify(invite), { onlyIf: { etagDoesNotMatch: "*" } });
  if (!saved) {
    if (!delivery) throw new Error("Could not save report invitation");
    const prior = await (await env.REPORTS.get(key))?.json();
    if (!current(prior) || prior.expiresAt !== invite.expiresAt || !reportFor(order, prior)) return null;
  }
  return { to: buyerEmail, token };
}

// Only a same-origin POST after user confirmation may spend the invitation.
export async function redeemReportInvite(request, env) {
  const url = new URL(request.url);
  if (url.protocol !== "https:" || url.pathname !== "/redeem" || url.search) return empty(404);
  if (request.method !== "POST") return empty(405);
  if (request.headers.get("Origin") !== url.origin) return empty(403);
  if (request.headers.get("Content-Length") !== "64") return empty(404);
  try {
    const token = await request.text();
    if (!/^[0-9a-f]{64}$/.test(token)) return empty(404);
    const prefix = scope(env);
    const key = prefix + "invites/" + await tokenDigest(token);
    const stored = await env.REPORTS.get(key);
    const invite = await stored?.json();
    if (!current(invite)) return empty(404);
    const order = await loadOrder(env, invite.orderId);
    if (!order || !reportFor(order, invite)) return empty(404);
    // Prepare the session before spending the invite. Only the conditional-write
    // winner receives the cookie. A failed preparation leaves the link usable.
    const session = randomToken();
    const tab = randomToken().slice(0, 32);
    const sessionKey = prefix + "sessions/" + await tokenDigest(session);
    const saved = await env.REPORTS.put(sessionKey,
      JSON.stringify({ ...invite, tab, expiresAt: Date.now() + 900_000 }), { onlyIf: { etagDoesNotMatch: "*" } });
    if (!saved) return empty(503);
    const used = await env.REPORTS.put(key, "null", { onlyIf: { etagMatches: stored.etag } });
    if (!used) {
      await env.REPORTS.delete(sessionKey);
      return empty(404);
    }
    return new Response(null, { status: 204, headers: {
      ...headers, "X-Report-Tab": tab,
      "Set-Cookie": "__Host-report-" + tab + "=" + session + "; Path=/; Max-Age=900; Secure; HttpOnly; SameSite=Strict",
    } });
  } catch {
    return empty(503);
  }
}

// Only the payment service may write sessions, orders and immutable files.
// A verified buyer gets a short-lived, random 32-byte HttpOnly cookie, encoded in hex.
// Do not put this route on the public rankings worker or expose the bucket.
export async function downloadReport(request, env, recheck) {
  const url = new URL(request.url);
  if (url.pathname !== "/download" || url.search || url.protocol !== "https:") return empty(404);
  if (request.method !== "GET") return empty(405);
  const tab = request.headers.get("X-Report-Tab");
  if (!tab || !/^[a-f0-9]{32}$/.test(tab)) return empty(404);
  const name = "__Host-report-" + tab + "=";
  const cookies = (request.headers.get("Cookie") || "").split(";")
    .map(c => c.trim()).filter(c => c.startsWith(name));
  if (cookies.length !== 1 || !/^[a-f0-9]{64}$/.test(cookies[0].slice(name.length))) return empty(404);
  try {
    const prefix = scope(env);
    const bucket = env.REPORTS;
    const tokenHash = await tokenDigest(cookies[0].split("=")[1]);
    const session = await (await bucket.get(prefix + "sessions/" + tokenHash))?.json();
    if (!current(session) || session.tab !== tab) return empty(404);
    const order = await loadOrder(env, session.orderId);
    if (!order) return empty(404);
    const file = reportFor(order, session);
    if (!file || !/^HotLens-[a-zA-Z0-9-]+\.zip$/.test(file)) return empty(404);
    if (!/^[a-f0-9]{64}$/.test(order.sha256)) return empty(503);
    if (recheck && !await recheck(order)) return empty(404);
    const object = await bucket.get(prefix + "files/" + order.sha256);
    // Buffer only small report bundles so no bytes escape before the checksum passes.
    if (!object || !object.size || object.size > 8 * 1024 * 1024) return empty(503);
    const bytes = await object.arrayBuffer();
    if (await sha256(bytes) !== order.sha256) return empty(503);
    return new Response(bytes, { headers: {
      ...headers,
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="' + file + '"',
    } });
  } catch {
    return empty(503);
  }
}
