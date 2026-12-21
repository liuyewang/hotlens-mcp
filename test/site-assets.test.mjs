import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { assetUpdates } from "../scripts/sync-site-assets.mjs";

test("site assets including the recovery page are synchronized", () => {
  assert.deepEqual([...assetUpdates().keys()], [], "Run node scripts/sync-site-assets.mjs");
});

test("changing a nested dependency refreshes only the relevant entries", t => {
  const dir = mkdtempSync(join(tmpdir(), "hotlens-assets-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = pathToFileURL(dir + "/");
  const write = (name, text) => writeFileSync(new URL(name, root), text);
  write("index.html", '<script src="/brief.js?v=old"></script>');
  write("404.html", '<link rel="stylesheet" href="/base.css">');
  write("boards.html", '<script src="/boards.js"></script>');
  write("boards.js", "export const boards = [];");
  write("base.css", "body {}");
  write("brief.js", 'import { key } from "./key.js";');
  write("key.js", "export const key = 1;");
  const apply = () => {
    const changes = assetUpdates(root);
    for (const [file, text] of changes) writeFileSync(file, text);
    return [...changes.keys()].map(file => file.href.slice(root.href.length)).sort();
  };
  assert.deepEqual(apply(), ["404.html", "boards.html", "brief.js", "index.html"]);
  assert.deepEqual(apply(), []);
  write("key.js", "export const key = 2;");
  assert.deepEqual(apply(), ["brief.js", "index.html"]);
  write("key.js", 'import "./brief.js";');
  assert.throws(() => assetUpdates(root), /Circular/);
});

test("every page uses the same versioned tab icon as the homepage", () => {
  const site = new URL("../site/", import.meta.url);
  const icons = name => readFileSync(new URL(name, site), "utf8").match(/<link rel="icon"[^>]*>/g);
  const home = icons("index.html");
  assert.equal(home?.length, 1);
  assert.match(home[0], /favicon\.svg\?v=.+?"/);
  for (const name of readdirSync(site).filter(n => n.endsWith(".html")))
    assert.deepEqual(icons(name), home, name);
});

test("home screen and private checkout pages use the public HotLens icons",async()=>{
  const site = new URL("../site/", import.meta.url);
  const links = html => html.match(/<link rel="(?:apple-touch-icon|icon)"[^>]*>/g);
  const expected = links(readFileSync(new URL("index.html",site),"utf8"));
  assert.equal(expected.length,2);
  for(const name of readdirSync(site).filter(n=>n.endsWith(".html")))
    assert.deepEqual(links(readFileSync(new URL(name,site),"utf8")),expected,name);
  const {purchasePage}=await import("../worker/src/report-purchase.mjs");
  const {claimPage}=await import("../worker/src/report-claim.mjs");
  for(const res of [purchasePage(false),purchasePage(true),claimPage(new Request("https://payments.test/claim"))]){
    assert.equal(res.headers.get("referrer-policy"),"no-referrer");
    assert.match(res.headers.get("content-security-policy"),/img-src https:\/\/hotlens\.ai\/favicon\.svg https:\/\/hotlens\.ai\/apple-touch-icon\.png;/);
    assert.deepEqual(links(await res.text()),expected.map(l=>l.replace('href="/','href="https://hotlens.ai/')));
  }
});
