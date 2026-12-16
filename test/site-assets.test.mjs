import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
