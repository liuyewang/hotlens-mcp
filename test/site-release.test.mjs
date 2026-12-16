import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { releaseFiles, verifyRelease } from "../scripts/check-site-release.mjs";

test("every public JS and CSS reference follows its own bytes, including shared and nested assets", () => {
  const files = releaseFiles();
  const paths = [...files.keys()].map(url => new URL(url));
  assert.ok(paths.every(url => url.origin === "https://hotlens.ai"));
  for (const path of ["/", "/boards", "/js/story-key.js", "/base.css", "/home.css", "/boards.css",
    "/brief.js", "/js/brief-search.js", "/js/boards.js", ...["api", "view", "storage", "share"].map(n => "/js/boards-" + n + ".js")]) {
    assert.equal(paths.filter(url => url.pathname === path).length, 1, path);
  }
  for (const [address, bytes] of files) {
    const url = new URL(address);
    if (!/\.(css|js)$/.test(url.pathname) || url.pathname === "/sitemap.css") continue;
    const version = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
    assert.equal(url.search, "?v=" + version, address);
  }
});

const url = "https://hotlens.ai/js/boards.js?v=123";
const files = new Map([[url, Buffer.from("current")]]);
test("a transient old script is reported even when the second read passes", async () => {
  const notes = [];
  let calls = 0;
  const failed = await verifyRelease(files, async (target, options) => {
    assert.equal(target, url);
    assert.equal(options.redirect, "error");
    return new Response(++calls === 1 ? "old" : "current", {headers: {"cf-cache-status":"HIT"}});
  }, line => notes.push(line), [0]);
  assert.equal(failed.length, 0);
  assert.equal(calls, 2);
  assert.match(notes[0], /mismatch.*HIT/);
  assert.ok(notes[0].includes(url));
});

test("wrong bytes, HTTP errors and rejected requests stay failed after bounded retries", async () => {
  for (const reply of [() => new Response("old"), () => new Response("current", {status: 503}),
    () => { throw new TypeError("redirect"); }]) {
    let calls = 0;
    assert.deepEqual(await verifyRelease(files, () => { calls++; return reply(); }, () => {}, [0]), [url]);
    assert.equal(calls, 2);
  }
});

test("site checks label every request, including a retry of an old asset", async () => {
  const agents = [];
  await verifyRelease(files, async (_, options) => {
    agents.push(new Headers(options.headers).get("user-agent"));
    return new Response(agents.length === 1 ? "old" : "current");
  }, () => {}, [0]);
  assert.deepEqual(agents, ["HotLens-Public-Check/1.0", "HotLens-Public-Check/1.0"]);
});

test("release verification follows the public sitemap and checks agent guidance and downloadable evidence", () => {
  const files = releaseFiles();
  const read = name => readFileSync(new URL("../site/" + name, import.meta.url));
  const pages = [...read("sitemap.xml").toString().matchAll(/<loc>([^<]+)<\/loc>/g)];
  assert.ok(pages.length >= 6);
  for (const [, address] of pages) {
    const slug = new URL(address).pathname.slice(1) || "index";
    assert.deepEqual(files.get(address), read(slug + ".html"), address);
  }
  for (const name of ["llms.txt", "openapi.json", "robots.txt", "sitemap.xml", "sitemap.css", "boards-manifest.json",
    "douyin-ranks-2026-12-06-to-16.csv", "douyin-evening-captures-2026-12-14-to-15.csv",
    "douyin-rankings-dec-2026.ris"]) {
    assert.deepEqual(files.get("https://hotlens.ai/" + name), read(name), name);
  }
});

test("only stale URLs are retried even when an old file persists for three reads", async () => {
  const landing = "https://hotlens.ai/weibo-phrases";
  const seen = [];
  const failed = await verifyRelease(new Map([...files, [landing, Buffer.from("current")]]), async target => {
    seen.push(target);
    return new Response(target === landing || seen.length === 5 ? "current" : "old");
  }, () => {}, [0, 0, 0]);
  assert.deepEqual(seen, [url, landing, url, url, url]);
  assert.deepEqual(failed, []);
});
