import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const docPath = join(import.meta.dirname, "..", "docs", "ops-cloud-mac-runbook.md");

test("runbook exists and covers credential matrix, rotation, health, failure classes, rollback", () => {
  const md = readFileSync(docPath, "utf8");

  // 凭证矩阵：用途 / 变量名 / 落点 / 是否入库。
  for (const varName of [
    "TOPHUB_KEY",
    "HOTLENS_POLL_SECRET",
    "HOTLENS_INGEST_SECRET",
    "HOTLENS_INGEST_URL",
    "CF_TOKEN",
  ]) {
    assert.ok(md.includes(varName), `runbook must document ${varName}`);
  }
  assert.match(md, /凭证矩阵|credential matrix/i);

  // 轮换：本地 cf.env 0600 与 Worker secret 同步；漏改其一静默 401。
  assert.match(md, /cf\.env/);
  assert.match(md, /0600/);
  assert.match(md, /401/);

  // 健康检查口径。
  assert.match(md, /\/health\/ready/);
  assert.match(md, /\/internal\/tasks/);

  // 失败分类对照与上游错误码。
  for (const cls of ["network", "http", "timeout", "schema", "coverage"]) {
    assert.ok(md.toLowerCase().includes(cls), `runbook must classify ${cls}`);
  }
  assert.match(md, /100300/);
  assert.match(md, /100202/);

  // 回滚绝不恢复 Webhook。
  assert.match(md, /绝不恢复|never restore/i);
  assert.match(md, /[Ww]ebhook/);

  // 不携带任何样例 secret 值。
  assert.doesNotMatch(md, /sk-[A-Za-z0-9]/);
  assert.doesNotMatch(md, /Bearer\s+[A-Za-z0-9._-]{12,}/);
});
