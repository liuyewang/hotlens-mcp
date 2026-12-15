import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const checklistPath = join(root, "docs", "reports", "hotlens-webhook-decommission-checklist-2026-12-09.md");
const runbookPath = join(root, "docs", "ops-cloud-mac-runbook.md");

test("decommission checklist covers five stages, retained write APIs, and rollback", () => {
  const md = readFileSync(checklistPath, "utf8");

  // 5 阶段：双跑观察 → 覆盖门实测 → 外部取消订阅 → Worker 移除 → 保留内部写 API。
  const stages = ["双跑", "覆盖", "外部", "Worker", "保留"];
  for (const stage of stages) {
    assert.ok(md.includes(stage), `checklist must cover stage: ${stage}`);
  }
  const numbered = md.match(/^\s*\d+\./gm) ?? [];
  assert.ok(numbered.length >= 5, "checklist must list at least five numbered steps");

  // 回滚：只关调度/卸载消费者；不 purge、不迁数据；绝不重新注册 Webhook。
  assert.match(md, /绝不恢复|never restore/i);
  assert.match(md, /crons:\s*\[\]/);
  assert.match(md, /bootout/);
  assert.match(md, /不\s*purge|不做数据迁移|不迁移数据/);

  // 保留的内部写 API。
  assert.match(md, /\/admin\/snapshot\//);
  assert.match(md, /\/internal\/acks/);

  // 当前事实：外部订阅未停用、路由未移除；不得提前勾选完成态。
  assert.ok(/未验证|未停用|尚未停用|未移除/.test(md), "checklist must mark external/route state as unverified or pending");
  assert.doesNotMatch(md, /^\s*-?\s*\[x\]/m);

  // 文档先行：清单不得包含自动执行移除/卸载的可执行命令步骤。
  assert.doesNotMatch(md, /^\s*launchctl bootstrap\b/m);
});

test("runbook retirement chapter links the decommission checklist", () => {
  const runbook = readFileSync(runbookPath, "utf8");
  assert.match(runbook, /hotlens-webhook-decommission-checklist-2026-12-09\.md/);
  assert.match(runbook, /绝不恢复|never restore/i);
});
