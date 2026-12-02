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
 * WeChat, not Zhihu.
 *
 * Zhihu and Toutiao moved into the free tier on 2026-12-02: a keyless install
 * now reaches them through api.hotlens.ai, so asserting a key error against
 * them would be asserting the old behaviour. WeChat 24h is the one board left
 * outside the allowlist, which makes it the remaining case of "this platform
 * exists, it just needs your own key".
 */
test("a keyed-only platform without a key says so, instead of claiming it does not exist", async () => {
  const saved = process.env.HOTLENS_TOPHUB_KEY;
  const savedAlt = process.env.tophub_data_key;
  delete process.env.HOTLENS_TOPHUB_KEY;
  delete process.env.tophub_data_key;
  try {
    const { fetchFromPlatforms } = await import("../src/sources/registry.js");
    let message = "";
    try {
      await fetchFromPlatforms(["wechat"], 5);
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    // The actionable fix has to be in the message: a user who reads "unknown
    // platform" would conclude the feature does not exist and stop looking.
    assert.match(message, /HOTLENS_TOPHUB_KEY/);
    assert.doesNotMatch(message, /Unknown platform/i);
  } finally {
    if (saved !== undefined) process.env.HOTLENS_TOPHUB_KEY = saved;
    if (savedAlt !== undefined) process.env.tophub_data_key = savedAlt;
  }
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
