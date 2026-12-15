import assert from "node:assert/strict";
import test from "node:test";
import { buildCoverage, gateBuckets, loadRegistry } from "../scripts/coverage-gate.mjs";

const registry = [
  { hashid: "A", name: "甲", source: "tophub" },
  { hashid: "B", name: "乙", source: "rebang" },
  { hashid: "C", name: "丙", source: "rebang" },
  { hashid: "D", name: "丁", source: "rebang" },
];
const watchlist = [{ hashid: "A", origin: "tophub" }, { hashid: "D", origin: "tophub" }];
const targets = [{ hashid: "B", url: "https://rebang.today/x?tab=b" }];

test("tophub eligible via API, rebang eligible via Ego, absent blocked", () => {
  const rows = buildCoverage(loadRegistry(registry), watchlist, targets);
  const by = Object.fromEntries(rows.map((r) => [r.hashid, r]));
  assert.equal(by.A.cloud_api, "eligible");
  assert.equal(by.A.executable, true);
  assert.equal(by.B.ego, "eligible");
  assert.equal(by.B.executable, true);
  assert.equal(by.C.ego, "absent");
  assert.equal(by.C.executable, false);
  const buckets = gateBuckets(rows);
  assert.equal(buckets.blocked.map((r) => r.hashid).includes("C"), true);
});

test("cloud API eligibility requires tophub source plus watchlist membership", () => {
  const rows = buildCoverage(loadRegistry(registry), watchlist, targets);
  const by = Object.fromEntries(rows.map((r) => [r.hashid, r]));
  // D is in the watchlist but its registry source is rebang, so the cloud
  // API path does not apply; only the Ego path could cover it, and targets
  // does not list it either.
  assert.equal(by.D.cloud_api, "absent");
  assert.equal(by.D.ego, "absent");
  assert.equal(by.D.executable, false);
});

test("configured rows stay NOT MET until Task 9 runtime evidence; MET starts empty", () => {
  const rows = buildCoverage(loadRegistry(registry), watchlist, targets);
  const buckets = gateBuckets(rows);
  assert.deepEqual(buckets.met.map((r) => r.hashid), []);
  assert.deepEqual(buckets.notMet.map((r) => r.hashid).sort(), ["A", "B"]);
  assert.deepEqual(buckets.blocked.map((r) => r.hashid).sort(), ["C", "D"]);
});

test("no fabricated URL or secret in reasons", () => {
  const rows = buildCoverage(loadRegistry(registry), watchlist, targets);
  for (const row of rows) {
    assert.doesNotMatch(row.reason, /^https?:\/\//);
    assert.doesNotMatch(row.reason, /https?:\/\//);
    assert.doesNotMatch(row.reason, /key|secret|token/i);
  }
});

test("buildCoverage fails fast on non-array registry input", () => {
  assert.throws(() => buildCoverage(null, [], []), /registry must be an array/);
  assert.throws(() => buildCoverage({}, [], []), /registry must be an array/);
});

test("gateBuckets fails fast on non-array rows input", () => {
  assert.throws(() => gateBuckets(null), /rows must be an array/);
  assert.throws(() => gateBuckets({}), /rows must be an array/);
});
