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

test("first-run navigation and table semantics survive narrow screens", () => {
  const site = read("site/index.html");
  assert.match(site, /class="nav-primary" href="#brief"/);
  assert.match(site, /class="nav-primary" href="#install"/);
  assert.match(site, /class="table-scroll" tabindex="0" role="region" aria-label="HotLens boards by category"/);
  assert.match(site, /\.table-scroll\s*\{[^}]*overflow-x:\s*auto/s);
  assert.match(site, /id="copy-status" role="status" aria-live="polite"/);
});

function luminance(hex) {
  const channels = hex.match(/\w\w/g).map((part) => parseInt(part, 16) / 255)
    .map((part) => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

test("meaningful secondary text meets normal-text contrast", () => {
  assert.ok(contrast("#8b9098", "#101214") >= 4.5);
  assert.ok(contrast("#8b9098", "#08090a") >= 4.5);
});

test("copy controls are real buttons with a 44px target and a manual-copy fallback", () => {
  const site = read("site/index.html");
  const copyButtons = [...site.matchAll(/<button[^>]*data-copy="[^"]*"[^>]*>/g)].map((m) => m[0]);
  assert.ok(copyButtons.length >= 2, "two install copy buttons rendered");
  for (const btn of copyButtons) {
    assert.match(btn, /type="button"/);
  }
  assert.match(site, /\.button\s*\{[^}]*min-height:\s*44px/s);
  assert.match(site, /catch\s*\{/);
  assert.match(site, /range\.selectNodeContents\(code\)/);
  assert.match(site, /Automatic copy failed\. The text is selected; press Ctrl\+C or Command\+C\./);
  assert.match(site, /Copied to clipboard\./);
});
