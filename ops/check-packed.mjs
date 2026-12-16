// Exercise the actual tarball as a new consumer. Resolver access is needed only
// for npm install. The MCP requests use fixtures and never contact a source.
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
const dir = mkdtempSync(join(tmpdir(), "hotlens-package-"));
const client = new Client({ name: "packed-check", version: "1" });
const npm = (cwd, ...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
  cwd, stdio: "inherit", timeout: 180_000,
});

try {
  npm(root, "pack", "--ignore-scripts", "--silent", "--pack-destination", dir);
  writeFileSync(join(dir, "package.json"), '{"private":true}');
  npm(dir, "install", "--ignore-scripts", "--no-fund", "--no-audit", "--engine-strict",
    "./" + pkg.name + "-" + pkg.version + ".tgz");
  const installed = join(dir, "node_modules", pkg.name);
  const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  assert.equal(manifest.version, pkg.version);
  assert.deepEqual(manifest.bin, pkg.bin);
  for (const path of Object.values(manifest.bin)) {
    assert.ok(readFileSync(join(installed, path), "utf8").startsWith("#!/usr/bin/env node"));
  }
  const fixture = join(dir, "fixture.mjs");
  writeFileSync(fixture, `
    globalThis.fetch = async url => {
      if (String(url) === "https://api.hotlens.ai/v1/catalogue") {
        return Response.json({data: [{hashid:"WxPub00001",name:"微信公众号",domain:"mp.weixin.qq.com"}]});
      }
      if (String(url) === "https://api.hotlens.ai/brief/2026-12-10") {
        return Response.json({date:"2026-12-10", generated_at:"2026-12-10T01:00:00Z",
          boards:[{platform:"zhihu",items:[{rank:1,title:"示例",title_en:"Example",gloss:"Context.",
            url:"https://example.org/question",correction:{date:"2026-12-11",note:"Updated."}}]}]});
      }
      throw Error("Unexpected network request");
    };
  `);
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ["--import", pathToFileURL(fixture).href, join(installed, manifest.bin[pkg.name])],
    cwd: dir, env: { HOME: dir, USERPROFILE: dir },
  }));
  assert.equal(client.getServerVersion().name, pkg.name);
  assert.equal(client.getServerVersion().version, pkg.version);
  assert.deepEqual((await client.listTools()).tools.map(t => t.name).sort(),
    ["cross_platform_view", "explain_topic", "get_history", "list_boards", "list_hot_topics"]);
  async function call(name, args) {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  assert.equal((await call("get_history", {})).total_dates, 0);
  const day = await call("get_history", { source: "public_brief", date: "2026-12-10" });
  assert.equal(day.items[0].title_en, "Example");
  assert.equal(day.items[0].correction.note, "Updated.");
  assert.equal((await call("get_history", {})).total_dates, 0);
  const matches = await call("list_boards", { query: "WeChat Official Accounts" });
  assert.equal(matches.boards[0].hashid, "WxPub00001");
  console.log("Packed client OK", pkg.version, process.version);
} finally {
  try { await client.close(); } finally { rmSync(dir, { recursive: true, force: true }); }
}
