import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadConfig } from "../src/config.js";
import { loadDotEnv } from "../src/env.js";
import { availablePlatforms, fetchFromPlatforms, resetCacheForTests } from "../src/sources/registry.js";
import { PLATFORM_IDS } from "../src/types.js";

test("reader keeps client settings and excludes unrelated local assignments", async t => {
  const dir = mkdtempSync(join(tmpdir(), "hotlens-reader-config-"));
  const file = join(dir, ".env");
  const original = process.env;
  t.after(() => { process.env = original; rmSync(dir, { recursive: true, force: true }); });
  process.env = { HOTLENS_LLM_MODEL: "client" };
  writeFileSync(file, [
    "HOTLENS_LLM_MODEL=file", "HOTLENS_CACHE_TTL_SECONDS=9", "HOTLENS_ARCHIVE_DIR=local",
    "HOTLENS_TOPHUB_KEY=fixture", "tophub_data_key=fixture", "CLOUDFLARE_API_TOKEN=fixture",
    "HOTLENS_POLL_SECRET=fixture", "UNRELATED=fixture",
  ].join("\n"));
  const { loadReaderEnv } = await import("../src/env.js");
  loadReaderEnv(file);
  assert.deepEqual(process.env, { HOTLENS_LLM_MODEL: "client", HOTLENS_CACHE_TTL_SECONDS: "9", HOTLENS_ARCHIVE_DIR: "local" });
  assert.equal(loadConfig().cacheTtlMs, 9000);
  loadDotEnv(file);
  assert.equal(process.env.tophub_data_key, "fixture");
  assert.equal(process.env.HOTLENS_TOPHUB_KEY, "fixture");
});

test("inherited operator settings neither enable platforms nor change the public Zhihu request", async t => {
  const original = process.env;
  t.after(() => { process.env = original; resetCacheForTests(); });
  const seen: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    seen.push(url);
    assert.ok(!JSON.stringify([...new Headers(options.headers)]).includes("fixture"));
    return Response.json({ data: { source_fetched_at: "2025-12-01T00:00:00Z",
      items: [{ title: "Sample", rank: 1, url: "https://example.org/story" }] } });
  });
  for (const env of [{}, { HOTLENS_TOPHUB_KEY: "fixture", tophub_data_key: "fixture" }]) {
    process.env = { ...env };
    resetCacheForTests();
    assert.ok(!("tophubKey" in loadConfig()));
    assert.deepEqual(availablePlatforms().sort(), [...PLATFORM_IDS].sort());
    const result = await fetchFromPlatforms(["zhihu"], 1);
    assert.equal(result.items[0].title, "Sample");
  }
  assert.deepEqual(seen, Array(2).fill("https://api.hotlens.ai/v1/boards/mproPpoq6O?limit=100"));
});
