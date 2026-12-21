// Exercise the actual tarball as a new consumer. Resolver access is needed only
// for npm install. MCP requests use fixtures unless --live is explicitly requested.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const [mode, published, ...extra] = process.argv.slice(2);
const live = mode === "--live";
assert.ok((!mode || live) && (published === undefined || /^\d+\.\d+\.\d+$/.test(published)) && !extra.length,
  "Usage: npm run test:pack -- [--live [published-version]]");
const dir = mkdtempSync(join(tmpdir(), "hotlens-package-"));
const client = new Client({ name: "packed-check", version: "1" });
const npm = (cwd, ...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
  cwd, stdio: "inherit", timeout: 180_000,
});

try {
  if (!published) npm(root, "pack", "--ignore-scripts", "--silent", "--pack-destination", dir);
  writeFileSync(join(dir, "package.json"), '{"private":true}');
  npm(dir, "install", "--ignore-scripts", "--no-fund", "--no-audit", "--engine-strict",
    "--registry=https://registry.npmjs.org", published ? pkg.name + "@" + published : "./" + pkg.name + "-" + pkg.version + ".tgz");
  const installed = join(dir, "node_modules", pkg.name);
  const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  assert.equal(manifest.version, published ?? pkg.version);
  assert.deepEqual(manifest.bin, pkg.bin);
  for (const path of Object.values(manifest.bin)) {
    assert.ok(readFileSync(join(installed, path), "utf8").startsWith("#!/usr/bin/env node"));
  }
  const fixture = join(dir, "fixture.mjs");
  if (!live) writeFileSync(fixture, `
    globalThis.fetch = async url => {
      if (String(url) === "https://api.hotlens.ai/v1/catalogue") {
        return Response.json({data: [{hashid:"WxPub00001",name:"微信公众号",domain:"mp.weixin.qq.com"}]});
      }
      const edition = "https://api.hotlens.ai/brief/2026-12-10";
      const single = String(url) === edition + "/zhihu/2ue5s0qybax6a";
      if (String(url) === edition || single) {
        return Response.json({scope:single ? "story" : undefined, date:"2026-12-10", generated_at:"2026-12-10T01:00:00Z",
          boards:[{platform:"zhihu",items:[{rank:1,title:"示例",title_en:"Example",gloss:"Context.",
            story_url:"https://hotlens.ai/?brief=2026-12-10&board=zhihu&story=2ue5s0qybax6a#story",
            url:"https://example.org/question",correction:{date:"2026-12-11",note:"Updated."}}]}]});
      }
      throw Error("Unexpected network request");
    };
  `);
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [...(live ? [] : ["--import", pathToFileURL(fixture).href]), join(installed, manifest.bin[pkg.name])],
    cwd: dir, env: { HOME: dir, USERPROFILE: dir },
  }));
  assert.equal(client.getServerVersion().name, pkg.name);
  assert.equal(client.getServerVersion().version, manifest.version);
  if (manifest.version === pkg.version) {
    const listing = JSON.parse(readFileSync(join(root, "server.json"), "utf8"));
    assert.equal(client.getServerVersion().websiteUrl, listing.websiteUrl);
    assert.deepEqual(client.getServerVersion().icons, listing.icons);
  }
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(),
    ["cross_platform_view", "explain_topic", "get_history", "list_boards", "list_hot_topics"]);
  async function call(name, args) {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  assert.equal((await call("get_history", {})).total_dates, 0);
  if (live) {
    const schema = tools.find(t => t.name === "get_history").inputSchema.properties;
    assert.ok(schema.source && schema.story_url, "Installed get_history lacks public citation support");
    const args = { source: "public_brief" };
    const edition = await call("get_history", { ...args, platform: "weibo", limit: 1 });
    assert.equal(edition.source, args.source);
    assert.equal(edition.items.length, 1);
    const [row] = edition.items;
    assert.equal(row.board, "weibo");
    assert.equal(row.rank, 1);
    assert.match(row.title, /\S/);
    assert.match(row.title_en, /[A-Za-z]/);
    assert.ok(Number.isFinite(Date.parse(row.source_fetched_at)));
    assert.match(row.url, /^https:\/\/s\.weibo\.com\//);
    assert.ok(row.story_json_url.startsWith(`https://api.hotlens.ai/brief/${edition.date}/weibo/`));
    assert.match(row.story_url, /^https:\/\/hotlens\.ai\//);
    for (const story_url of [row.story_url, row.story_json_url]) {
      const single = await call("get_history", { ...args, story_url });
      assert.equal(single.scope, "story");
      assert.equal(single.date, edition.date);
      assert.equal(single.source_url, row.story_json_url);
      assert.deepEqual(single.items, [row]);
    }
    console.log("Public citation OK", row.story_json_url);
  } else {
    const day = await call("get_history", { source: "public_brief", date: "2026-12-10" });
    assert.equal(day.items[0].title_en, "Example");
    assert.equal(day.items[0].correction.note, "Updated.");
    const reordered = "https://hotlens.ai/?board=zhihu&brief=2026-12-10&story=2ue5s0qybax6a";
    const story = await call("get_history", { source: "public_brief", story_url: reordered });
    assert.equal(story.scope, "story");
    assert.equal(story.source_url, "https://api.hotlens.ai/brief/2026-12-10/zhihu/2ue5s0qybax6a");
    assert.deepEqual(story.items, day.items);
    const matches = await call("list_boards", { query: "WeChat Official Accounts" });
    assert.equal(matches.boards[0].hashid, "WxPub00001");
  }
  assert.equal((await call("get_history", {})).total_dates, 0);
  console.log(published ? "npm client OK" : "Local tarball OK", manifest.version, process.version);
} finally {
  try { await client.close(); } finally { rmSync(dir, { recursive: true, force: true }); }
}
