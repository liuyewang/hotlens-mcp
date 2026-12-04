import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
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
