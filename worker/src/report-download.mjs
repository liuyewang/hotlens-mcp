import { reportFor } from "../../ops/lib/report-access.mjs";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
const empty = status => new Response(null, { status, headers });

async function sha256(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
}

// Only the payment service may write sessions, orders and immutable files.
// A verified buyer gets a short-lived, random 32-byte HttpOnly cookie, encoded in hex.
// Do not put this route on the public rankings worker or expose the bucket.
export async function downloadReport(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== "/download" || url.search || url.protocol !== "https:") return empty(404);
  if (request.method !== "GET") return empty(405);
  const cookies = (request.headers.get("Cookie") || "").split(";")
    .map(c => c.trim()).filter(c => c.startsWith("__Host-report="));
  if (cookies.length !== 1 || !/^__Host-report=[a-f0-9]{64}$/.test(cookies[0])) return empty(404);
  const { WAFFO_MODE: mode, WAFFO_STORE_ID: store, REPORTS: bucket } = env;
  if (!["test", "prod"].includes(mode) || !store || !/^[a-zA-Z0-9_-]+$/.test(store)) return empty(503);
  const prefix = mode + "/" + store + "/";
  try {
    const tokenHash = await sha256(new TextEncoder().encode(cookies[0].split("=")[1]));
    const session = await (await bucket.get(prefix + "sessions/" + tokenHash))?.json();
    if (!Number.isSafeInteger(session?.expiresAt) || session.expiresAt <= Date.now() ||
        typeof session.orderId !== "string" || !/^ORD_[a-zA-Z0-9_-]+$/.test(session.orderId)) return empty(404);
    const order = await (await bucket.get(prefix + "orders/" + session.orderId))?.json();
    if (order?.mode !== mode || order.storeId !== store) return empty(404);
    const file = reportFor(order, session);
    if (!file || !/^HotLens-[a-zA-Z0-9-]+\.zip$/.test(file)) return empty(404);
    if (!/^[a-f0-9]{64}$/.test(order.sha256)) return empty(503);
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
