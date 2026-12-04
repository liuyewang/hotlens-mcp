import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("public onboarding is complete and does not promise universal English", () => {
  const readme = read("README.md");
  const site = read("site/index.html");
  const pkg = JSON.parse(read("package.json"));
  const registry = JSON.parse(read("server.json"));
  assert.match(readme, /"mcpServers"/);
  assert.match(readme, /Node\.js 18 or newer/);
  assert.match(readme, /Use HotLens to list the top 5 current Weibo topics/);
  assert.match(readme, /34 Chinese boards, a free English daily brief, and optional BYOK explanations/i);
  assert.match(site, /"mcpServers"/);
  assert.doesNotMatch(site, /needs an aggregator key|Five boards, twenty items each|Every headline, in English/i);
  assert.doesNotMatch(site, /34 boards[^<.\n]{0,80}in English|China's hottest boards[^<.\n]{0,80}in English/i);
  assert.doesNotMatch(readme, /34 boards[^<.\n]{0,80}in English/i);
  assert.doesNotMatch(readme, /twice-daily snapshot|twice a day/i);
  assert.equal(pkg.description, "34 Chinese boards, a free English daily brief, and optional BYOK explanations.");
  assert.equal(registry.description, pkg.description);
});
