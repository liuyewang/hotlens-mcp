import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { build } from "esbuild";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";

test("private report downloads recheck buyer, order, current refund status and artifact", async t => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      import { downloadReport, issueReportInvite, redeemReportInvite } from "./worker/src/report-download.mjs";
      // Test harness only. Issuance is never exposed as an HTTP route in the module.
      export default { async fetch(req, env) {
        const path = new URL(req.url).pathname;
        if (path === "/fixture") return Response.json(await issueReportInvite(env, "ORD_123"));
        if (path === "/redeem") return redeemReportInvite(req, env);
        return downloadReport(req, env);
      } };
    ` }, bundle: true, write: false, format: "esm",
  });
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: bundle.outputFiles[0].text, compatibilityDate: "2026-12-02",
    bindings: { WAFFO_MODE: "test", WAFFO_STORE_ID: "shop" }, r2Buckets: ["REPORTS"],
    outboundService: () => new Response(null, { status: 503 }),
  }));
  t.after(() => mf.dispose());
  const bucket = await mf.getR2Bucket("REPORTS");
  const hash = value => createHash("sha256").update(value).digest("hex");
  const token = "a".repeat(64);
  const session = { tab: "b".repeat(32), buyerEmail: "buyer@example.org", orderId: "ORD_123", productId: "PROD_EV",
    expiresAt: Date.now() + 60000 };
  const bytes = Buffer.from("PK-test-fixture");
  const order = { ...session, mode: "test", storeId: "shop", state: "paid",
    file: "HotLens-EV.zip", sha256: hash(bytes) };
  const prefix = "test/shop/";
  const save = patch => bucket.put(prefix + "orders/ORD_123", JSON.stringify({ ...order, ...patch }));
  const grant = patch => bucket.put(prefix + "sessions/" + hash(token), JSON.stringify({ ...session, ...patch }));
  const key = prefix + "files/" + order.sha256;
  const url = "https://payments.test/download";
  async function check(status, cookie = token, path = "", method = "GET", tab = session.tab) {
    const res = await mf.dispatchFetch(url + path, { method, headers: { Cookie: "__Host-report-" + tab + "=" + cookie, "X-Report-Tab": tab } });
    assert.equal(res.status, status);
    assert.match(res.headers.get("Cache-Control"), /no-store/);
    if (status === 200) {
      assert.equal(res.headers.get("Content-Disposition"), 'attachment; filename="HotLens-EV.zip"');
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);
    } else assert.equal(await res.text(), "");
  }
  await check(404);
  await grant({});
  await check(404);
  await save({});
  await check(503);
  await bucket.put(key, "wrong report");
  await check(503);
  await bucket.put(key, bytes);
  await check(200);
  await check(404, "");
  await check(404, "b".repeat(64));
  await check(404, token, "?buyerEmail=buyer@example.org");
  await check(405, token, "", "POST");
  for (const patch of [{ state: "pending" }, { state: "review" }, { state: "refunded" },
    { storeId: "other" }, { mode: "prod" }, { buyerEmail: "other@example.org" },
    { productId: "PROD_OTHER" }, { orderId: "ORD_999" }, { file: "../other.zip" }]) {
    await save(patch);
    await check(404);
  }
  await save({});
  await grant({ expiresAt: Date.now() - 1 });
  await check(404);

  const origin = "https://payments.test";
  const issue = async () => (await mf.dispatchFetch(origin + "/fixture")).json();
  const redeem = (body, source = origin) => mf.dispatchFetch(origin + "/redeem", {
    method: "POST", headers: { Origin: source, "Content-Type": "text/plain" }, body,
  });
  const invite = await issue();
  assert.equal(invite.to, session.buyerEmail);
  assert.match(invite.token, /^[0-9a-f]{64}$/);
  const inviteKey = prefix + "invites/" + hash(invite.token);
  const record = await (await bucket.get(inviteKey)).json();
  assert.equal(JSON.stringify(record).includes(invite.token), false);
  assert.equal((await mf.dispatchFetch(origin + "/redeem")).status, 405);
  assert.equal((await redeem(invite.token, "https://other.test")).status, 403);
  assert.equal((await redeem("a".repeat(65))).status, 404);
  const attempts = await Promise.all([redeem(invite.token), redeem(invite.token)]);
  assert.deepEqual(attempts.map(r => r.status).sort(), [204, 404]);
  const cookie = attempts.find(r => r.status === 204).headers.get("Set-Cookie");
  assert.match(cookie, /^__Host-report-[a-f0-9]{32}=[a-f0-9]{64};/);
  for (const flag of ["Secure", "HttpOnly", "Path=/", "SameSite=Strict", "Max-Age=900"]) {
    assert.ok(cookie.split("; ").includes(flag));
  }
  const issued = cookie.split(";")[0].split("=")[1];
  assert.notEqual(issued, invite.token);
  const tab = attempts.find(r => r.status === 204).headers.get("X-Report-Tab");
  assert.match(tab, /^[a-f0-9]{32}$/);
  await check(200, issued, "", "GET", tab);
  await check(404, issued); // Another tab cannot silently download this file.
  await check(404, invite.token);
  assert.equal((await redeem(invite.token)).status, 404);
  const expired = await issue();
  await bucket.put(prefix + "invites/" + hash(expired.token), JSON.stringify({ ...record, expiresAt: 1 }));
  assert.equal((await redeem(expired.token)).status, 404);
  const unused = await issue();
  await save({ state: "refunded" });
  assert.equal((await redeem(unused.token)).status, 404);
  await check(404, issued, "", "GET", tab);
  assert.equal(await issue(), null);
});

test("claim page keeps private links out of URLs sent to the server and requires confirmation", async () => {
  const { claimPage } = await import("../worker/src/report-claim.mjs");
  const url = "https://payments.test/claim";
  const res = claimPage(new Request(url));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Referrer-Policy"), "no-referrer");
  assert.match(res.headers.get("Cache-Control"), /no-store/);
  assert.match(res.headers.get("Content-Security-Policy"), /frame-ancestors 'none'/);
  const html = await res.text();
  assert.match(html, /history.replaceState/);
  assert.match(html, /Privacy Policy/);
  assert.match(html, /Terms of Service/);
  assert.equal(claimPage(new Request(url + "?token=bad")).status, 404);
});
