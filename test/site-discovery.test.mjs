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
