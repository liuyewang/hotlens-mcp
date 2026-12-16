import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("public onboarding is complete and does not promise universal English", () => {
  const readme = read("README.md");
  const site = read("site/index.html") + read("site/home.css");
  const pkg = JSON.parse(read("package.json"));
  const registry = JSON.parse(read("server.json"));
  assert.match(readme, /"mcpServers"/);
  assert.match(readme, /For English on a new installation[^\n]*Node\.js 18 or newer/);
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

test("registry links point to the public package's source and homepage", () => {
  const pkg = JSON.parse(read("package.json"));
  const registry = JSON.parse(read("server.json"));
  assert.equal(registry.name, pkg.mcpName);
  assert.equal(registry.title, "HotLens MCP");
  assert.equal(registry.websiteUrl, pkg.homepage);
  assert.equal(registry.repository.source, "github");
  assert.equal(`git+${registry.repository.url}.git`, pkg.repository.url);
});

test("first-run navigation and table semantics survive narrow screens", () => {
  const site = read("site/index.html") + read("site/home.css");
  assert.match(site, /class="nav-primary" href="#brief"/);
  assert.match(site, /class="nav-primary" href="#install"/);
  assert.match(site, /class="table-scroll" tabindex="0" role="region" aria-label="HotLens boards by category"/);
  assert.match(site, /\.table-scroll\s*\{[^}]*overflow-x:\s*auto/s);
  assert.match(site, /id="copy-status" role="status" aria-live="polite"/);
});

test("homepage exposes a boards entry in primary nav and lists it in the sitemap", () => {
  const site = read("site/index.html") + read("site/home.css");
  const sitemap = read("site/sitemap.xml");
  assert.match(site, /<a class="nav-primary" href="\/boards">Boards<\/a>/);
  // Existing Brief and Install nav anchors keep their order; the boards entry sits between them.
  const briefIdx = site.indexOf('href="#brief"');
  const boardsIdx = site.indexOf('href="/boards"');
  const installIdx = site.indexOf('href="#install"');
  assert.ok(briefIdx !== -1 && installIdx !== -1);
  assert.ok(briefIdx < boardsIdx && boardsIdx < installIdx);
  assert.match(sitemap, /<loc>https:\/\/hotlens\.ai\/boards<\/loc>/);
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
  const base = read("site/base.css");
  const muted = base.match(/--muted:\s*(#[a-f0-9]+)/)[1];
  const pale = base.match(/--pale:\s*(#[a-f0-9]+)/)[1];
  assert.ok(contrast(muted, pale) >= 4.5);
  assert.ok(contrast(muted, "#ffffff") >= 4.5);
});

test("copy controls are real buttons with a 44px target and a manual-copy fallback", () => {
  const site = read("site/index.html") + read("site/home.css");
  const copyButtons = [...site.matchAll(/<button[^>]*data-copy="[^"]*"[^>]*>/g)].map((m) => m[0]);
  assert.ok(copyButtons.length >= 2, "two install copy buttons rendered");
  for (const btn of copyButtons) {
    assert.match(btn, /type="button"/);
  }
  assert.match(site, /\.button[^{}]*\{[^}]*min-height:\s*44px/s);
  assert.match(site, /catch\s*\{/);
  assert.match(site, /range\.selectNodeContents\(code\)/);
  assert.match(site, /Automatic copy failed\. The text is selected; press Ctrl\+C or Command\+C\./);
  assert.match(site, /Copied to clipboard\./);
});

test("the reader starts on the brief and the header links to both reading and installation", () => {
  const site = read("site/index.html") + read("site/home.css");
  const nav = site.match(/<nav[^>]*>([\s\S]*?)<\/nav>/)[1];
  assert.match(nav, /href="#brief" aria-current="page">Brief<\/a>/);
  assert.match(nav, /href="#install">Get MCP<\/a>/);
  assert.ok(site.indexOf('id="brief-app"') < site.indexOf('id="install"'));
  assert.match(site, /stdio MCP server/i);
  assert.match(site, /client configuration/i);
});

test("category table scroll region locks a 720px minimum and a focus outline", () => {
  const site = read("site/index.html") + read("site/home.css");
  assert.match(site, /\.table-scroll table\s*\{[^}]*min-width:\s*720px/s);
  assert.match(site, /\.table-scroll:focus-visible\s*\{[^}]*outline/s);
});

// --- Runtime copy-handler contract: vm + lightweight DOM fakes ---------------
// This is a DOM fake, NOT a real-browser verification: no layout, clipboard
// permission, selection rendering, or screen reader is exercised here.

function extractInlineCopyScript(html) {
  const m = html.match(/<script>\s*([\s\S]*?)<\/script>/);
  assert.ok(m, "inline copy script present");
  return m[1];
}

function makeButton({ copy, code }) {
  const button = {
    textContent: "Copy",
    dataset: { copy },
    parentElement: { querySelector: (sel) => (sel === "code" ? code : null) },
    listeners: {},
  };
  button.addEventListener = (type, handler) => { button.listeners[type] = handler; };
  return button;
}

function runCopyScript({ buttons, writeText }) {
  const status = { textContent: "" };
  const selection = {
    ranges: [],
    removeAllRanges() { this.ranges = []; },
    addRange(range) { this.ranges.push(range); },
  };
  const ranges = [];
  const sandbox = {
    document: {
      querySelector: (sel) => (sel === "#copy-status" ? status : null),
      querySelectorAll: () => buttons,
      createRange: () => {
        const range = {
          selectNodeContents(node) {
            if (!node) throw new Error("NotFoundError: selectNodeContents called with null");
            range.node = node;
          },
        };
        ranges.push(range);
        return range;
      },
    },
    window: { getSelection: () => selection },
    navigator: { clipboard: writeText ? { writeText } : undefined },
    setTimeout: () => {},
  };
  vm.runInNewContext(extractInlineCopyScript(read("site/index.html")), sandbox, {
    filename: "inline-copy.js",
  });
  return { status, selection, ranges };
}

test("copy handler announces success through the live region (DOM fake)", async () => {
  const button = makeButton({ copy: "npx -y hotlens-mcp", code: { tag: "code" } });
  const writeText = async () => {};
  const { status, selection } = runCopyScript({ buttons: [button], writeText });

  await button.listeners.click();

  assert.equal(button.textContent, "Copied");
  assert.match(status.textContent, /Copied to clipboard\./);
  assert.equal(selection.ranges.length, 0);
});

test("copy failure selects the sibling code and announces the fallback (DOM fake)", async () => {
  const code = { tag: "code" };
  const button = makeButton({ copy: "curl https://api.hotlens.ai/brief", code });
  const writeText = async () => { throw new Error("denied"); };
  const { status, selection, ranges } = runCopyScript({ buttons: [button], writeText });

  await button.listeners.click();

  assert.equal(ranges[0].node, code);
  assert.equal(selection.ranges.length, 1);
  assert.equal(button.textContent, "Select & copy");
  assert.match(status.textContent, /Automatic copy failed\. The text is selected; press Ctrl\+C or Command\+C\./);
});

test("copy failure without a sibling code stays on screen and includes the copied text (DOM fake)", async () => {
  const button = makeButton({ copy: "npx -y hotlens-mcp", code: null });
  const writeText = async () => { throw new Error("denied"); };
  const { status, selection, ranges } = runCopyScript({ buttons: [button], writeText });

  await assert.doesNotReject(() => button.listeners.click());

  assert.equal(button.textContent, "Select & copy");
  assert.equal(ranges.length, 0);
  assert.equal(selection.ranges.length, 0);
  assert.match(status.textContent, /npx -y hotlens-mcp/);
  assert.match(status.textContent, /Copy this manually/i);
});

test("MCP installation advice separates the recommended LTS from the package minimum", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(JSON.parse(read("package-lock.json")).packages[""].engines.node, pkg.engines.node);
  const setup = read("site/index.html").split("Install the MCP server</h3>")[1].split("</p>")[0];
  const recommended = setup.match(/Node\.js \d+ LTS/)?.[0];
  assert.ok(recommended);
  const instructions = read("README.md").split("**For live rankings**")[1].split("Add this to")[0];
  assert.ok(instructions.includes(recommended));
  assert.match(instructions, /EBADENGINE[^\n]+lockfile/);
});

test("the visible MCP client configuration copies the displayed JSON and can be selected manually", async () => {
  const install = read("site/index.html").split('id="install"')[1].split("</section>")[0];
  const match = install.match(/<pre[^>]*><code>([^<]+)<\/code>/);
  assert.ok(match.index < install.indexOf("<details>"));
  assert.match(install, /data-copy="" aria-label="Copy MCP client configuration"/);
  assert.match(install, /Chinese titles only/);
  assert.match(install, /https:\/\/api\.hotlens\.ai\/brief/);
  const expected = read("README.md").split("## Quick start")[1].split("```json")[1].split("```")[0];
  const code = { textContent: match[1] };
  const button = makeButton({ copy: "", code });
  let copied;
  runCopyScript({ buttons: [button], writeText: async text => { copied = text; } });
  await button.listeners.click();
  assert.equal(copied, code.textContent);
  assert.deepEqual(JSON.parse(copied), JSON.parse(expected));
  const { selection } = runCopyScript({ buttons: [button] });
  await button.listeners.click();
  assert.equal(selection.ranges[0].node, code);
});

test("the no-install Weibo prompt matches the README and selects the full text if copying fails", async () => {
  const html = read("site/index.html").split('<details id="assistant-prompt">')[1]?.split("</details>")[0];
  assert.ok(html);
  const prompt = html.match(/<code>([^<]+)<\/code>/)[1];
  assert.equal(prompt, read("README.md").split("```text\n")[1].split("```")[0].trim());
  assert.match(prompt, /https:\/\/api\.hotlens\.ai\/brief/);
  const latest = '<a href="https://api.hotlens.ai/brief">Latest brief (JSON)</a>';
  assert.ok(html.includes(latest), "the named link must remain after the reader replaces its placeholder");
  assert.ok(prompt.includes("https://hotlens.ai/") && prompt.includes("Latest brief (JSON)"));
  assert.match(prompt, /archive example/i);
  assert.match(prompt, /paste a HotLens citation/);
  assert.match(prompt, /source_fetched_at/);
  assert.match(prompt, /correction date and note/);
  assert.match(prompt, /story_json_url/);
  assert.match(html, /Cite/);
  const code = { textContent: prompt };
  const button = makeButton({ copy: "", code });
  let copied;
  runCopyScript({ buttons: [button], writeText: async text => { copied = text; } });
  await button.listeners.click();
  assert.equal(copied, prompt);
  const { selection } = runCopyScript({ buttons: [button] });
  await button.listeners.click();
  assert.equal(selection.ranges[0].node, code);
});

test("the first installed prompt reads English without local history and copies independently of the config", async () => {
  const readme = read("README.md");
  const setup = readme.split("## Quick start")[1].split("## What you get")[0];
  const install = read("site/index.html").split('id="install"')[1].split("</section>")[0];
  const card = install.split('id="first-brief"')[1];
  assert.ok(card);
  const prompt = card.match(/<code>([^<]+)<\/code>/)[1];
  assert.equal(prompt, setup.split("```text\n")[1].split("```")[0].trim());
  assert.match(prompt, /get_history/);
  const args = JSON.parse(prompt.match(/\{[^}]+\}/)[0]);
  assert.deepEqual(args, {source:"public_brief", platform:"weibo", limit:3});
  assert.ok(read("site/llms.txt").includes(JSON.stringify(args)));
  assert.match(prompt, /source_fetched_at/);
  assert.match(prompt, /correction/i);
  assert.match(prompt, /story_json_url/);
  assert.match(card, /data-copy="" aria-label="Copy English brief prompt"/);
  const code = { textContent: prompt };
  const button = makeButton({ copy: "", code });
  let copied;
  runCopyScript({ buttons: [button], writeText: async text => { copied = text; } });
  await button.listeners.click();
  assert.equal(copied, prompt);
  const { selection } = runCopyScript({ buttons: [button] });
  await button.listeners.click();
  assert.equal(selection.ranges[0].node, code);
});

test("shared RSS links open feed choices and both copy actions give feedback beside the feeds", async () => {
  const html = read("site/index.html");
  const panel = html.split('<details id="feed-options">')[1].split("</details>")[0];
  const script = extractInlineCopyScript(html);
  for (const hash of ["#brief", "#follow", "#feed-options"]) {
    const listeners = {};
    const choices = {open:false};
    const follow = {addEventListener: (type, fn) => listeners[type] = fn};
    const window = {location:{hash}, addEventListener:(type, fn) => listeners[type] = fn};
    vm.runInNewContext(script, { window, document: {
      querySelector: sel => ({".follow":follow, "#feed-options":choices})[sel],
      querySelectorAll: () => []
    }});
    assert.equal(choices.open, hash !== "#brief");
    window.location.hash = "#follow";
    listeners.hashchange();
    assert.ok(choices.open);
    choices.open = false;
    listeners.click();
    assert.ok(choices.open);
  }
  assert.match(panel, /role="status"/);
  for (const feed of ["brief", "headlines"]) {
    const url = "https://api.hotlens.ai/" + feed + ".xml";
    const code = {textContent:url};
    const button = makeButton({copy:url, code});
    const near = {textContent:""};
    button.closest = selector => selector === "#feed-options" ? {querySelector: () => near} : null;
    let copied;
    const {status} = runCopyScript({buttons:[button],writeText:async v=>copied=v});
    await button.listeners.click();
    assert.equal(copied,url);
    assert.match(near.textContent,/Copied/);
    assert.equal(status.textContent,"");
    const {selection} = runCopyScript({buttons:[button]});
    await button.listeners.click();
    assert.equal(selection.ranges[0].node,code);
    assert.match(near.textContent,/selected/i);
    assert.match(near.textContent,/tap/i);
  }
});
