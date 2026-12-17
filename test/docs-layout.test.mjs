import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import test from "node:test";

const path = (relative) => new URL(`../${relative}`, import.meta.url);

test("point-in-time reports have one indexed home", () => {
  for (const name of [
    "HotLens-项目接手评审与技术说明书-2026-12-03.md",
    "HotLens-R2迁移验收报告-2026-12-03.md",
  ]) {
    assert.equal(existsSync(path(`docs/reports/${name}`)), true);
    assert.equal(existsSync(path(name)), false);
  }
  const index = readFileSync(path("docs/README.md"), "utf8");
  assert.match(index, /docs\/reports\/|reports\//);
  assert.match(index, /superpowers\/specs/);
});

test("maintained guides, reports and archives are reachable from the documentation index", () => {
  const seen = new Set();
  const visit = url => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    const body = readFileSync(url, "utf8").replace(/^```[^\n]*\n[\s\S]*?^```/gm, "");
    for (const [, target] of body.matchAll(/\]\(([^\s)]+)\)/g)) {
      if (/^(?:[a-z]+:|#|\/)/i.test(target)) continue;
      const link = new URL(target, url);
      link.hash = "";
      assert.ok(existsSync(link), `${decodeURI(url.pathname)} → ${target}`);
      if (link.href.startsWith(path("docs/").href) && link.pathname.endsWith(".md")) visit(link);
    }
  };
  visit(path("docs/README.md"));
  for (const file of readdirSync(path("docs"), { recursive: true })) {
    if (file.endsWith(".md")) assert.ok(seen.has(path("docs/" + file).href), "Unlinked guide: " + file);
  }
});

test("offline selfcheck flags unused runtime modules but allows ambient declarations", t => {
  const root = mkdtempSync(join(tmpdir(), "hotlens-selfcheck-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ["src", "scripts"]) mkdirSync(join(root, dir));
  copyFileSync(path("scripts/selfcheck.mjs"), join(root, "scripts/selfcheck.mjs"));
  writeFileSync(join(root, "src/types.d.ts"), 'declare module "*/board.js" {}');
  writeFileSync(join(root, "src/unused.ts"), "export const unused = true;");
  for (const name of ["server.json", "package-lock.json"]) {
    writeFileSync(join(root, name), JSON.stringify({ version: "1.0.0" }));
  }
  // Stub only the two unrelated npm steps. Never run the real test suite recursively.
  writeFileSync(join(root, "package.json"), JSON.stringify({
    version: "1.0.0",
    scripts: { test: `node -e "console.log('# pass 1 # fail 0')"`, build: "node --version" },
  }));
  const result = spawnSync(process.execPath, ["scripts/selfcheck.mjs", "--offline", "--json"], {
    cwd: root, encoding: "utf8",
  });
  assert.ok(result.stdout, result.stderr);
  assert.equal(result.status, 1, result.stderr);
  const failures = JSON.parse(result.stdout).checks.filter(check => check.status === "fail");
  assert.deepEqual(failures.map(check => check.detail), ["unused.ts"]);
});
