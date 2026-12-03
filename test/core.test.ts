import assert from "node:assert/strict";
import { test } from "node:test";
import { TtlCache } from "../src/cache.js";
import { explainTitle } from "../src/enrich/explain.js";
import { extractJson, validateExplanation } from "../src/enrich/explain.js";
import type { AppConfig } from "../src/config.js";

test("normalizeForMatch strips punctuation, spaces and hashtags", async () => {
  const { normalizeForMatch } = await import("../src/tools/crossPlatformView.js");
  assert.equal(normalizeForMatch("#孙颖莎 11比0后笑了"), "孙颖莎11比0后笑了");
  assert.equal(normalizeForMatch("Hello, World!"), "helloworld");
  assert.equal(normalizeForMatch("  A  B  "), "ab");
});

test("titleMatches finds substrings in Chinese titles", async () => {
  const { titleMatches } = await import("../src/tools/crossPlatformView.js");
  assert.equal(titleMatches("孙颖莎11比0后笑了", "孙颖莎"), true);
  assert.equal(titleMatches("【话题】孙颖莎夺冠", "孙颖莎"), true);
  assert.equal(titleMatches("完全无关的标题", "孙颖莎"), false);
  assert.equal(titleMatches("anything", "   "), false);
});

test("extractJson removes markdown fences", () => {
  const raw = '```json\n{"a":1}\n```';
  assert.equal(extractJson(raw), '{"a":1}');
});

test("extractJson isolates object from prose", () => {
  const raw = 'Here you go: {"a": {"b": 2}} hope that helps';
  assert.equal(extractJson(raw), '{"a": {"b": 2}}');
});

test("extractJson throws when no object present", () => {
  assert.throws(() => extractJson("no json here"), /No JSON object/);
});

test("validateExplanation rejects missing required fields", () => {
  assert.throws(
    () => validateExplanation({ title_en: "x", background: "y" }),
    /missing title_en/,
  );
});

test("validateExplanation defaults unknown enums safely", () => {
  const out = validateExplanation({
    title_en: "Title",
    background: "bg",
    why_it_matters: "why",
    entities: ["A", 1, "B"],
    sentiment: "whatever",
    confidence: "unknown",
  });
  assert.equal(out.sentiment, "neutral");
  assert.equal(out.confidence, "low");
  assert.deepEqual(out.entities, ["A", "B"]);
});

test("ttl cache expires entries", async () => {
  const cache = new TtlCache<number>(30);
  cache.set("k", 1);
  assert.equal(cache.get("k"), 1);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(cache.get("k"), undefined);
});

test("explain_topic degrades instead of throwing without a key", async () => {
  const config: AppConfig = {
    llm: { apiKey: undefined, baseUrl: "https://api.openai.com/v1", model: "x" },
    cacheTtlMs: 1000,
    requestTimeoutMs: 1000,
  };
  const out = await explainTitle({ title: "某条热榜", platform: "baidu" }, config);
  assert.equal("degraded" in out && out.degraded, true);
  if ("degraded" in out) {
    assert.match(out.hint, /HOTLENS_LLM_API_KEY/);
  }
});

/**
 * Nothing is keyed-only any more.
 *
 * This test used to assert that WeChat answered with a "set HOTLENS_TOPHUB_KEY"
 * message. That premise was wrong: WeChat's public page parses to the same 30
 * items the paid API returns. Asserting the constants instead of the network
 * keeps the test honest and offline -- fetching for real would make CI depend on
 * the aggregator being up, and would pass for the wrong reason when it is not.
 */
test("no platform requires the caller to bring a key", async () => {
  const { TOPHUB_PLATFORMS, FREE_TIER_PLATFORMS } = await import("../src/types.js");
  assert.equal(
    TOPHUB_PLATFORMS.length,
    0,
    `nothing should need a key, but ${TOPHUB_PLATFORMS.join(", ")} still does`,
  );
  // The intent is "no platform asks the caller for a key", not "this specific
  // board exists". WeChat 24h (WnBe01o371) was taken down upstream on
  // 2026-12-03; our own WeChat scraper still serves that content through
  // `board: "WxPub00001"` and `category: "general"`, with no key. Pinning this
  // assertion to a hashid would have turned a dead upstream board into a red
  // test that says nothing about the promise being kept.
  assert.ok(FREE_TIER_PLATFORMS.length > 0, "the free tier must still cover at least one aggregator-only board");
});

test("an actually unknown platform lists what is available", async () => {
  const { fetchFromPlatforms } = await import("../src/sources/registry.js");
  let message = "";
  try {
    await fetchFromPlatforms(["bluesky" as never], 5);
  } catch (err) {
    message = err instanceof Error ? err.message : String(err);
  }
  assert.match(message, /Unknown platform/);
  assert.match(message, /weibo/);
});
