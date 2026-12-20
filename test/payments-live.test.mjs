import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/src/payments-live.mjs";

test("live preflight never enables checkout or accepts a caller-selected shop", async () => {
  const env = { WAFFO_MODE:"prod", LIVE_ACCESS:"a".repeat(64), WAFFO_STORE_ID:"other" };
  const req = (path, key = env.LIVE_ACCESS) => worker.fetch(new Request("https://example.org/" + path,
    {method:"POST",headers:{Authorization:"Bearer " + key}}), env);
  for (const path of ["checkout","webhook","check?store=other","invite","download"])
    assert.equal((await req(path)).status,404);
  assert.equal((await req("check","b".repeat(64))).status,404);
  assert.equal((await req("check")).status,503);
  env.LIVE_ACCESS = "";
  assert.equal((await req("check")).status,404);
});
