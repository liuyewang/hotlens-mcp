import { test } from "node:test";
import assert from "node:assert/strict";
import { auditPublicData } from "../scripts/lib/public-health.mjs";

const registry = {
  defaults: { demo: { fresh_after_minutes: 540, min_items: 2 } },
  boards: [{ hashid: "one", source: "demo", categories: ["news"] }],
};
const now = Date.parse("2026-12-16T02:00:00Z");
const capture = "2026-12-16T00:00:00Z";
function sample(path) {
  if (path.startsWith("/v1/")) return { data: { category: "news", boards: [{
    hashid: "one", items: [{}, {}], source_fetched_at: capture,
    stale: false, degraded: false, availability: { status: "fresh", degraded: false },
  }] } };
  const date = path.split("/")[2] ?? "2026-12-16";
  return { date, generated_at: date + "T01:10:00Z",
    boards: ["weibo", "douyin", "zhihu", "bilibili"].map(platform => ({
      platform, items: [{ rank: 1, title: "题", title_en: "Test", url: "https://example.org", source_fetched_at: date + "T00:00:00Z" }],
    })) };
}

test("the seven-day window allows the morning edition time to publish, including a pre-cutoff release", async () => {
  const calls = [];
  const read = path => { calls.push(path); return sample(path); };
  assert.deepEqual(await auditPublicData(registry, read, now - 1), []);
  assert.ok(calls.includes("/brief/2026-12-09"));
  calls.length = 0;
  assert.deepEqual(await auditPublicData(registry, read, now), []);
  assert.ok(!calls.includes("/brief/2026-12-09"));
  const old = path => sample(path === "/brief" ? "/brief/2026-12-15" : path);
  assert.deepEqual(await auditPublicData(registry, old, now - 1), []);
  assert.match((await auditPublicData(registry, old, now)).join(), /latest/);
});

test("reports a missed day separately from bad responses and a missing translation", async () => {
  const errors = await auditPublicData(registry, path => {
    if (path.endsWith("-15")) throw Error("HTTP 404");
    const data = sample(path);
    if (path.endsWith("-14")) data.boards[0].items[0].title_en = " ";
    if (path.endsWith("-13")) data.date = "2026-12-12";
    return data;
  }, now);
  assert.equal(errors.length, 3);
  for (const date of ["13", "14", "15"]) assert.ok(errors.some(e => e.includes("2026-12-" + date)));
});

test("independently checks age and coverage even when the service reports fresh", async () => {
  for (const alter of [
    b => { b.source_fetched_at = null; },
    b => { b.source_fetched_at = "2026-12-15T16:59:59Z"; },
    b => { b.source_fetched_at = "2026-12-16T02:01:00Z"; },
    b => { b.items.pop(); }, b => { b.degraded = true; }, b => { b.hashid = "other"; },
  ]) {
    const errors = await auditPublicData(registry, path => {
      const response = sample(path);
      if (response.data) alter(response.data.boards[0]);
      return response;
    }, now);
    assert.match(errors.join(), /one/);
  }
});
