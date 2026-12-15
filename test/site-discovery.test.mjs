import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const home = readFileSync(new URL("../site/index.html", import.meta.url), "utf8");

test("the homepage advertises the brief feed and describes snapshots accurately", () => {
  const feed = home.match(/<link rel="alternate" type="application\/json"[^>]*>/)?.[0];
  assert.ok(feed?.includes('href="https://api.hotlens.ai/brief"'));
  const meta = JSON.parse(home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(meta.url, "https://hotlens.ai/");
  assert.match(meta.featureList.join(" "), /snapshots/i);
  assert.doesNotMatch(home, /right now|in real time/i);
});

test("readers can pick a dated edition on the first screen without installing a client", () => {
  assert.ok(home.indexOf('id="brief"') < home.indexOf('id="install"'));
  assert.match(home, /<input[^>]*type="date"[^>]*name="brief"[^>]*aria-label="Choose an edition"/);
  assert.doesNotMatch(home, /<form\b/, "production CSP blocks form submissions");
  assert.match(home, /<h1>The China Brief<\/h1>/);
});

test("unknown URLs have a real recovery page with both reading paths", () => {
  const missing = readFileSync(new URL("../site/404.html", import.meta.url), "utf8");
  assert.match(missing, /name="robots" content="noindex"/);
  assert.match(missing, /href="\/#brief"/);
  assert.match(missing, /href="\/boards"/);
});
