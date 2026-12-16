import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { publishBrief } from "../src/archive/publish.js";

const day = { date: "2026-12-15", generated_at: "2026-12-15T01:00:00Z", model: "mock", boards: [] };
function setup(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "hotlens-kv-"));
  const saved = process.env;
  process.env = { HOME: home, HOTLENS_BRIEF_KV_ID: "brief-test" };
  t.after(() => {
    process.env = saved;
    rmSync(home, { recursive: true, force: true });
  });
  const file = join(home, ".hotlens", "cf.env");
  mkdirSync(join(home, ".hotlens"));
  writeFileSync(file, 'export CF_TOKEN="local-test"\nCLOUDFLARE_ACCOUNT_ID=local-account\nOTHER=private\n', { mode: 0o600 });
  const writes: Request[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    writes.push(new Request(url, init));
    return Response.json({success:true});
  });
  return { file, writes };
}

test("launchd can publish the brief from cf.env without loading unrelated secrets into the environment", async t => {
  const { writes } = setup(t);
  await publishBrief(day);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].method, "PUT");
  assert.equal(writes[0].url, "https://api.cloudflare.com/client/v4/accounts/local-account/storage/kv/namespaces/brief-test/values/brief%3A2026-12-15");
  assert.equal(writes[0].headers.get("Authorization"), "Bearer local-test");
  assert.deepEqual(await writes[0].json(), day);
  assert.equal(process.env.OTHER, undefined);
  assert.equal(process.env.CF_TOKEN, undefined);
});

test("a missing operator file skips publishing without breaking local archives", async t => {
  const { file, writes } = setup(t);
  rmSync(file);
  await publishBrief(day);
  assert.equal(writes.length, 0);
});

test("an exposed operator file is refused before any request", async t => {
  const { file, writes } = setup(t);
  chmodSync(file, 0o644);
  await assert.rejects(publishBrief(day), /0600/);
  assert.equal(writes.length, 0);
});

test("an explicit credential pair takes priority, individual credentials cannot be mixed", async t => {
  const { writes } = setup(t);
  process.env.CLOUDFLARE_API_TOKEN = "alternate-test";
  await assert.rejects(publishBrief(day), /conflict/);
  assert.equal(writes.length, 0);
  process.env.CLOUDFLARE_ACCOUNT_ID = "other-account";
  await publishBrief(day);
  assert.equal(writes[0].headers.get("Authorization"), "Bearer alternate-test");
  assert.match(writes[0].url, /accounts\/other-account\//);
});

test("KV refusal fails the job without logging the upstream body", async t => {
  setup(t);
  t.mock.method(globalThis, "fetch", async () => new Response("private error", { status: 403 }));
  const errors = t.mock.method(console, "error", () => {});
  await assert.rejects(publishBrief(day), { message: "Brief publication failed (HTTP 403)" });
  assert.equal(errors.mock.callCount(), 0);
});

test("an incomplete local KV configuration cannot look like a successful job", async t => {
  const { file, writes } = setup(t);
  writeFileSync(file, "CF_TOKEN=local-test\n");
  await assert.rejects(publishBrief(day), /incomplete/i);
  assert.equal(writes.length, 0);
});

test("KV acknowledgement records receipt time separately from generation", async t => {
  setup(t);
  const logs = t.mock.method(console, "log", () => {});
  const before = Date.now();
  await publishBrief(day);
  const after = Date.now();
  assert.equal(logs.mock.callCount(), 1);
  const line = String(logs.mock.calls[0].arguments[0]);
  assert.ok(line.startsWith("[hotlens brief] published brief:" + day.date + " to KV acknowledged_at="));
  const stamp = line.split("acknowledged_at=")[1];
  assert.equal(new Date(stamp).toISOString(), stamp);
  assert.ok(before <= Date.parse(stamp) && Date.parse(stamp) <= after);
});

test("a 200 without an explicit KV success is unconfirmed and never retried or logged as published", async t => {
  setup(t);
  const bodies = ['{"success":false,"errors":["private"]}', '{"success":"true"}', '{}', 'null', 'private HTML', ''];
  let responseBody: string;
  const fetches = t.mock.method(globalThis, "fetch", async () => new Response(responseBody));
  const logs = t.mock.method(console, "log", () => {});
  for (const body of bodies) {
    responseBody = body;
    await assert.rejects(publishBrief(day), { message: "Brief publication unconfirmed (HTTP 200). Check KV before retrying." });
  }
  assert.equal(fetches.mock.callCount(), bodies.length);
  assert.equal(logs.mock.callCount(), 0);
});
