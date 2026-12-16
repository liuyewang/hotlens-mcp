import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = file => readFileSync(new URL("../site/" + file, import.meta.url), "utf8");

test("agents get a text guide to the public brief and source timestamps", () => {
  const guide = read("llms.txt");
  assert.match(guide, /^# HotLens/);
  assert.doesNotMatch(guide, /<!doctype|<html|\/internal\/|\/admin\//i);
  assert.ok(guide.includes("(https://api.hotlens.ai/brief)"));
  assert.ok(guide.includes("(https://api.hotlens.ai/v1/categories)"));
  assert.ok(guide.includes("source_fetched_at"));
  for (const [, url] of guide.matchAll(/\]\((https:\/\/hotlens\.ai\/[^)]*)\)/g)) {
    const page = new URL(url);
    if (page.pathname.endsWith(".csv")) {
      const header = page.pathname === "/douyin-evening-captures-2026-12-14-to-15.csv"
        ? "captured_utc,rank,video_url" : "edition,rank,video_url,captured_utc,generated_utc,edition_url";
      assert.equal(read(page.pathname.slice(1)).split(/\r?\n/, 1)[0], header);
      continue;
    }
    const html = read((page.pathname.slice(1) || "index") + ".html");
    assert.ok(html.includes('rel="canonical" href="' + page.origin + page.pathname + '"'), url);
    if (page.hash) assert.ok(html.includes('id="' + page.hash.slice(1) + '"'), url);
  }
});
