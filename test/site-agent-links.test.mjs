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
  assert.ok(guide.includes("(https://hotlens.ai/openapi.json)"));
  for (const [, url] of guide.matchAll(/\]\((https:\/\/hotlens\.ai\/[^)]*)\)/g)) {
    const page = new URL(url);
    if (page.pathname === "/openapi.json") {
      assert.equal(JSON.parse(read("openapi.json")).openapi, "3.1.0");
      continue;
    }
    if (page.pathname.endsWith(".csv")) {
      const header = {
        "/aito-m7-sources-2026-12.csv": "source,published_or_captured,chinese_search_term,english_note,unresolved_question,source_url",
        "/douyin-evening-captures-2026-12-14-to-15.csv": "captured_utc,rank,video_url",
        "/douyin-ranks-2026-12-06-to-16.csv": "edition,rank,video_url,captured_utc,generated_utc,edition_url",
      }[page.pathname];
      assert.equal(read(page.pathname.slice(1)).replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0], header);
      continue;
    }
    const html = read((page.pathname.slice(1) || "index") + ".html");
    assert.ok(html.includes('rel="canonical" href="' + page.origin + page.pathname + '"'), url);
    if (page.hash) assert.ok(html.includes('id="' + page.hash.slice(1) + '"'), url);
  }
});

test("readers and agents can fetch both Douyin CSVs from the pandas example's revision", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const base = readme.match(/base = "(https:\/\/raw\.githubusercontent\.com\/liuyewang\/hotlens-mcp\/[a-f0-9]{40}\/site\/)"/)?.[1];
  assert.ok(base);
  for (const file of ["douyin-rankings-dec-2026.html", "llms.txt"]) {
    const text = read(file);
    for (const csv of ["douyin-ranks-2026-12-06-to-16.csv", "douyin-evening-captures-2026-12-14-to-15.csv"]) {
      assert.ok(text.includes(base + csv), file + " is missing the mirror for " + csv);
    }
    assert.ok(text.includes("https://github.com/liuyewang/hotlens-mcp#how-often-did-the-same-douyin-video-appear-at-a-different-rank"));
  }
});
