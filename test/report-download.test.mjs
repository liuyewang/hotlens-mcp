import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { build } from "esbuild";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";

test("private report downloads recheck buyer, order, current refund status and artifact", async t => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      import { downloadReport } from "./worker/src/report-download.mjs";
      export default { fetch(req, env) { return downloadReport(req, env); } };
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
  const session = { buyerEmail: "buyer@example.org", orderId: "ORD_123", productId: "PROD_EV",
    expiresAt: Date.now() + 60000 };
  const bytes = Buffer.from("PK-test-fixture");
  const order = { ...session, mode: "test", storeId: "shop", state: "paid",
    file: "HotLens-EV.zip", sha256: hash(bytes) };
  const prefix = "test/shop/";
  const save = patch => bucket.put(prefix + "orders/ORD_123", JSON.stringify({ ...order, ...patch }));
  const grant = patch => bucket.put(prefix + "sessions/" + hash(token), JSON.stringify({ ...session, ...patch }));
  const key = prefix + "files/" + order.sha256;
  const url = "https://payments.test/download";
  async function check(status, cookie = token, path = "", method = "GET") {
    const res = await mf.dispatchFetch(url + path, { method, headers: { Cookie: "__Host-report=" + cookie } });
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
});
