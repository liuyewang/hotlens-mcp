import test from "node:test";
import assert from "node:assert/strict";
import { releaseFiles, verifyRelease } from "../scripts/check-site-release.mjs";

test("release checks use the exact frontend imports, including nested and unversioned assets", () => {
  const paths = [...releaseFiles().keys()].map(url => new URL(url));
  assert.ok(paths.every(url => url.origin === "https://hotlens.ai"));
  for (const key of ["/", "/boards", "/js/story-key.js", "/base.css"]) {
    assert.ok(paths.some(url => url.pathname === key), key);
  }
  for (const key of ["/brief.js", "/js/boards.js", "/js/boards-api.js", "/js/brief-search.js", "/home.css"]) {
    assert.ok(paths.some(url => url.pathname === key && url.searchParams.has("v")), key);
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
