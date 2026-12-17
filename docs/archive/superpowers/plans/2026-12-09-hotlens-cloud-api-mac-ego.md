# HotLens 云端主动 API + 本机 Ego 消费 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 tophub 采集改为云端 Cron 主动调度，本机 Mac 经认证内部接口只消费 fallback/积压任务（Ego 执行 rebang 范围），用 Durable Objects 做 claim/lease/fencing/幂等协调，最终停用上游 Webhook 并保留内部快照写 API。

**Architecture:** Worker `scheduled` 到点主动调上游 API；成功走既有 R2 写路径，失败在 DO 任务表写最小 fallback 任务。Mac launchd 5 分钟轮询自建 Worker 内部 HTTP 接口，原子 claim 带租约与 fencing token，Ego 真实语法执行并在所有路径收尾 `task.finish({ keep: [] })`，成功校验后写 R2 并 ack。协调状态落 DO；R2 存 last-good/blob；KV 仅 legacy 回退。

**Tech Stack:** Node.js ≥18，原生 ESM，TypeScript，`node:test` 经 `tsx`，Cloudflare Worker（`scheduled`、Durable Objects、R2、既有 KV），本机 launchd，ego-browser v2.2.1 运行时，Git `main` 单分支。

## Global Constraints

- 规格基线：`docs/superpowers/specs/2026-12-09-hotlens-cloud-api-mac-ego-design.md`；兼容边界以 `docs/superpowers/specs/2026-12-04-hotlens-independent-boards-design.md` 为准，不修订该 UI 规格。
- 保护文件：`/Users/guan/Documents/ChatGPT/热榜2英文MCP/海外用户体验报告-2026-12-03.md` 永不读取、修改、暂存、上传；禁止 `git add -A` / `git add .` / 宽 glob 暂存。
- 进行中的 UI Task 6 工作区文件（`site/boards.html`、`site/boards.css`、`site/js/boards.js`、`site/js/boards-view.js`、`test/helpers/`、`test/site-boards.test.mjs`）不属于本计划；不得修改、暂存或提交。
- 本计划文档撰写阶段：不写业务代码、不部署、不 commit。执行阶段按任务逐个提交，一次一个可测试交付物。
- 不改变 `/brief` 响应契约、公开快照既有字段、`/boards` 行为、公开 manifest 结构；新增内部路由前缀 `/internal`。
- 协调状态不得落 KV；R2 不得当分布式锁或 lease 登记表；不引入 Cloudflare Queues（理由见规格 §11.1）。
- Secret 仅存 0600 本地文件或 Worker secret；仓库、日志、错误消息、产物、R2 记录中不得出现 secret 值；各密钥独立，不复用上游 provider key。
- 覆盖门诚实处理：缺失目标不得伪造 URL 或声称 34/34 兜底；未覆盖榜最终标 NOT MET / BLOCKED；不新增猜测端点。
- 测试证据分级：Node 纯函数/契约/DO 单测为非视觉证据；真实浏览器、系统分享、剪贴板、读屏、本机唤醒补跑未实测前一律标 **未验证**。
- 命令基线：测试 `node --import tsx --test test/<file>`；Worker 类型检查 `npm run typecheck:worker`；注册表检查 `npm run check:registry`；全量 `npm test`。

---

## File Structure

| 文件 | 职责 |
|---|---|
| `scripts/coverage-gate.mjs` | 对比注册表 / watchlist / rebang targets，产出每榜可执行路径与 MET/NOT MET/BLOCKED 报告 |
| `test/coverage-gate.test.mjs` | 覆盖门分类、absent 隔离、无猜测 URL、状态枚举测试 |
| `worker/src/tasks-do.ts` | DO 任务表：状态机、原子 claim、fencing、lease、退避、max attempts、Alarm 回收 |
| `test/tasks-do.test.ts` | DO 状态转移、fencing 拒绝、租约过期、退避计算、幂等、max attempts 测试 |
| `worker/src/internal-api.ts` | `/internal` 认证、任务查询、claim、ack 校验与响应；复用既有归属/条目校验 |
| `test/internal-api.test.ts` | 401/422/413/409/404、成功 ack 写 R2、fencing 不匹配拒绝测试 |
| `worker/src/tasks-dispatcher.ts` | Cron 调度：可覆盖榜上游拉取、失败分类、成功写 R2、失败写 fallback 任务 |
| `test/tasks-dispatcher.test.ts` | 调度分发、失败分类、fallback 创建、成功写路径隔离测试 |
| `worker/wrangler.toml` | DO 绑定与 `triggers.crons`（`0 0 * * *`、`0 12 * * *`） |
| `ops/ego-consumer.mjs` | Mac 消费者：轮询、claim、Ego 执行、归一校验、ack、离线退出、日志脱敏 |
| `ops/ego/consumer-fetch.js` | Ego 脚本：单任务空间、目标解析、绝对路径产物、所有路径 `task.finish({ keep: [] })` |
| `test/ego-consumer.test.mjs` | 空轮询退出、claim 隔离、失败 ack、离线不发请求、凭证脱敏、consumer-id 持久化 |
| `ops/ego-consumer.plist` | launchd 5 分钟间隔定义（StartInterval 300） |
| `ops/ego-consumer-daily.sh` | 消费者 shell 入口：source 0600 环境、参数守卫、退出码 |
| `ops/install.sh` | 既有复制到 `~/.hotlens` 流程扩展到消费者脚本与 Ego 脚本 |
| `.env.example` | 新增 `HOTLENS_POLL_SECRET` 等变量名（无值、无示例 secret） |
| `docs/ops-cloud-mac-runbook.md` | 凭证矩阵、轮换、Webhook 退役顺序、回滚清单、健康检查口径 |
| `docs/reports/hotlens-coverage-gate-2026-12-09.md` | 覆盖门实测报告（Task 1 生成草稿，Task 9 填实测结论） |
| `docs/reports/hotlens-cloud-mac-verification-2026-12-09.md` | 真实 Ego dry-run、回归基线、未验证项最终验收报告 |

## Dependency Order

```text
Task 1 覆盖门脚本 + 报告草稿
  └─ Task 2 DO 状态机
      └─ Task 3 内部 HTTP 接口
          └─ Task 4 云端 Cron 调度 + wrangler 绑定
              └─ Task 5 Mac 消费者 + Ego 脚本
                  └─ Task 6 launchd 安装/卸载 + 环境样例
                      └─ Task 7 凭证轮换与运行手册
                          └─ Task 8 Webhook 退役顺序与回滚清单（文档先行，代码移除在双跑验证后）
                              └─ Task 9 真实 Ego dry-run 验证 + 覆盖门结论回填
                                  └─ Task 10 全量回归 + 最终验收报告
```

---

### Task 1: 覆盖门脚本与报告草稿

**Files:**
- Create: `scripts/coverage-gate.mjs`
- Create: `test/coverage-gate.test.mjs`
- Create: `docs/reports/hotlens-coverage-gate-2026-12-09.md`（Task 9 回填实测）

**Interfaces:**
- Consumes: `registry/boards.json`（`{hashid,name,display,domain,source,...}`）、`ops/watchlist.json`（`{boards:[{hashid,origin}]}`）、`ops/ego/rebang-targets.json`（`[{hashid,url,...}]`）。
- Produces:
  - `loadRegistry(boards: unknown[]): RegBoard[]`
  - `buildCoverage(registry: RegBoard[], watchlist: WatchEntry[], targets: Target[]): CoverageRow[]`
  - `gateBuckets(rows: CoverageRow[]): { met: CoverageRow[]; notMet: CoverageRow[]; blocked: CoverageRow[] }`
  - `CoverageRow = { hashid, name, cloud_api: "eligible"|"absent", ego: "eligible"|"absent", executable: boolean, reason: string }`
  - CLI：`node scripts/coverage-gate.mjs` 写报告文件并打印计数；退出码 0（有 absent 不算脚本失败）。

- [ ] **Step 1: 写失败测试**

```js
import assert from "node:assert/strict";
import test from "node:test";
import { buildCoverage, gateBuckets } from "../scripts/coverage-gate.mjs";

const registry = [
  { hashid: "A", name: "甲", source: "tophub" },
  { hashid: "B", name: "乙", source: "rebang" },
  { hashid: "C", name: "丙", source: "rebang" },
];
const watchlist = [{ hashid: "A", origin: "tophub" }];
const targets = [{ hashid: "B", url: "https://rebang.today/x?tab=b" }];

test("tophub eligible via API, rebang eligible via Ego, absent blocked", () => {
  const rows = buildCoverage(registry, watchlist, targets);
  const by = Object.fromEntries(rows.map((r) => [r.hashid, r]));
  assert.equal(by.A.cloud_api, "eligible");
  assert.equal(by.A.executable, true);
  assert.equal(by.B.ego, "eligible");
  assert.equal(by.B.executable, true);
  assert.equal(by.C.ego, "absent");
  assert.equal(by.C.executable, false);
  const buckets = gateBuckets(rows);
  assert.equal(buckets.blocked.map((r) => r.hashid).includes("C"), true);
});

test("no fabricated URL in reasons", () => {
  const rows = buildCoverage(registry, watchlist, targets);
  for (const row of rows) assert.doesNotMatch(row.reason, /^https?:\/\//);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --import tsx --test test/coverage-gate.test.mjs`
Expected: FAIL，`scripts/coverage-gate.mjs` 不存在或导出缺失。

- [ ] **Step 3: 实现最小脚本**

- 读三个输入文件；`cloud_api = "eligible"` 当且仅当 registry.source === `"tophub"` 且 watchlist 含同 hashid；`ego = "eligible"` 当且仅当 targets 含同 hashid。
- `executable = cloud_api === "eligible" || ego === "eligible"`；`reason` 说明缺失路径，不含 URL。
- 桶划分：有任一 eligible 且 Ego/API 路径已实测前置条件留待 Task 9；脚本首版把「配置存在」的行归入 `notMet`（待实测），双路径 absent 归入 `blocked`；`met` 仅由 Task 9 实测回填。
- 报告含：34 榜总数、三桶计数、每榜行、未验证声明（Ego 可执行性、云端出口可达性）。

- [ ] **Step 4: 运行确认通过**

Run: `node --import tsx --test test/coverage-gate.test.mjs`
Expected: PASS。

- [ ] **Step 5: 提交（执行阶段）**

```bash
git add scripts/coverage-gate.mjs test/coverage-gate.test.mjs docs/reports/hotlens-coverage-gate-2026-12-09.md
git commit -m "feat: add cloud/ego coverage gate for HotLens boards"
```

### Task 2: Durable Objects 任务状态机

**Files:**
- Create: `worker/src/tasks-do.ts`
- Create: `test/tasks-do.test.ts`

**Interfaces:**
- Consumes: 任务记录字段（规格 §5.1）；`registry.ts` 归属校验在 Task 3 接入。
- Produces:
  - `class HotlensTaskDO { constructor(state: DurableObjectState, env: Env)`
  - `createTask(input: { job_id: string; source: string; hashid: string; failure_class: string | null; run_slot: string }): Promise<TaskRecord>`
  - `claim(input: { consumer_id: string; source: string; job_ids: string[]; lease_ms: number; now: number }): Promise<ClaimResult[]>`
  - `ack(input: { consumer_id: string; fencing_token: string; job_id: string; status: "succeeded"|"failed"; result_ref?: string; content_hash?: string; last_error?: string }): Promise<TaskRecord>`
  - `getTask(job_id: string): Promise<TaskRecord | null>`
  - `listEligible(source: string, limit: number, now: number): Promise<TaskRecord[]>`
  - `alarm(): Promise<void>`
  - `fencing_token = `${owner_id}:${version}``；`ClaimResult = { job_id, fencing_token, lease_deadline, attempts, next_attempt_at }`。

- [ ] **Step 1: 写失败测试**

覆盖：
- 新建任务 `pending`；同 `job_id` 重复 `createTask` 返回原记录，不覆盖。
- `claim` 原子 CAS：首个消费者 claim 成功；第二个 claim 同 job_id 被拒（未过期）。
- 过期租约：`lease_deadline` 早于 `now` 后可被另一消费者 claim，fencing version 递增。
- `ack` fencing 不匹配返回 409 语义错误（抛 `FencingError` 或返回 `{status:409}`，由 Task 3 映射 HTTP）。
- 退避：`next_attempt_at = now + min(24h, 30s * 2^(attempts-1))`，±20% 抖动区间内。
- `max_attempts`（默认 5）耗尽转 `failed`，不再回收。
- 成功幂等：已 `succeeded` 记录重复 ack 不重写 `result_ref`。
- `listEligible` 过滤未到 `next_attempt_at`、非 expired/dead 记录。

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { HotlensTaskDO } from "../worker/src/tasks-do.ts";

// 用内存 state stub：存储 Map<string, unknown>；alarm 可置空。
test("claim is atomic and fencing rejects stale owner", async () => {
  const state = memoryState();
  const do_ = new HotlensTaskDO(state, {} as any);
  await do_.createTask({ job_id: "s1:watch:A", source: "watch", hashid: "A", failure_class: "network", run_slot: "2026-12-09:08" });
  const first = await do_.claim({ consumer_id: "c1", source: "watch", job_ids: ["s1:watch:A"], lease_ms: 300_000, now: 0 });
  assert.equal(first[0].job_id, "s1:watch:A");
  const second = await do_.claim({ consumer_id: "c2", source: "watch", job_ids: ["s1:watch:A"], lease_ms: 300_000, now: 0 });
  assert.equal(second.length, 0);
  await assert.rejects(() => do_.ack({ consumer_id: "c2", fencing_token: second[0]?.fencing_token ?? "x", job_id: "s1:watch:A", status: "succeeded" }));
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --import tsx --test test/tasks-do.test.ts`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 实现 DO 状态机**

- 存储键：`task:{job_id}`；内存 Map 实现按 `state.storage` 事务接口对齐（get/put/delete）。
- 转移规则严格按规格 §5.3；lease 默认 300_000ms，上限 12h；退避公式 §5.5；`max_attempts` 从 `env.TASK_MAX_ATTEMPTS ?? 5`。
- Alarm：`alarm()` 扫描过期租约，回收或转 failed；`claim`/`ack` 内设置下次 alarm 时间。
- 不在 DO 内做 R2 写入；R2 写由 Task 3/4 调用方完成。

- [ ] **Step 4: 运行确认通过**

Run: `node --import tsx --test test/tasks-do.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交（执行阶段）**

```bash
git add worker/src/tasks-do.ts test/tasks-do.test.ts
git commit -m "feat(worker): add durable task lease, fencing, and retry state machine"
```

### Task 3: 内部认证 HTTP 接口

**Files:**
- Create: `worker/src/internal-api.ts`
- Modify: `worker/src/index.ts`（新增 `/internal/*` 路由分发；不改既有路由）
- Create: `test/internal-api.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `HotlensTaskDO`；`worker/src/registry.ts` 归属；既有 `equalSecret`、条目/时间校验口径。
- Produces:
  - `isAuthorized(request: Request, secret: string | undefined): boolean`
  - `handleInternalTasksGet(request: Request, env: Env, taskDO: HotlensTaskDO): Promise<Response>`
  - `handleInternalClaims(request: Request, env: TaskDO): Promise<Response>`
  - `handleInternalAcks(request: Request, env: Env, taskDO: HotlensTaskDO): Promise<Response>`
  - `validateAckPayload(json: unknown): AckPayload`（信封、归属、条目、尺寸、时间校验；失败抛 `ValidationError`）
  - 路由：`GET /internal/tasks`、`POST /internal/claims`、`POST /internal/acks`、`GET /internal/tasks/:job_id`。

- [ ] **Step 1: 写失败测试**

用内存 R2 stub + 内存 DO stub，断言：
- 无 `Authorization` 或 secret 不匹配 → 401。
- 非法信封（schema_version、category、run_id）→ 422。
- 归属不匹配（watch 榜归 rebang）→ 422。
- 条目 title/url 非法 → 422；body >5MB → 413。
- 成功 ack：DO 记 succeeded，R2 写 `v2/snapshots/{source}/{run_id}.json` 与 `v2/sources/{source}/current.json`，响应 `{stored:true, job_id, result_ref}`。
- fencing 不匹配 → 409；unknown job_id → 404。
- 响应与日志不含 secret；请求头 secret 不回显。

```ts
test("ack succeeds and writes R2 last-good with valid fencing", async () => {
  // 构造 env：内存 SNAPSHOTS、HOTLENS_POLL_SECRET="poll-secret"
  // 内存 DO：预置 pending 任务 s1:watch:A
  const res = await handleInternalAcks(requestWith({
    method: "POST",
    authorization: "Bearer poll-secret",
    body: { consumer_id: "c1", fencing_token: "c1:1", job_id: "s1:watch:A", status: "succeeded", schema_version: "2.0", run_id: "watch-1", boards: [{ hashid: "A", items: [{ rank: 1, title: "t", url: "https://example.com/a" }] }] },
  }), env, taskDO);
  assert.equal(res.status, 200);
  // 断言 R2 current 与 snapshot 键已写；响应 JSON 无 secret 字段。
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --import tsx --test test/internal-api.test.ts`
Expected: FAIL，`internal-api.ts` 不存在。

- [ ] **Step 3: 实现接口**

- 认证常量时间比较；secret 来自 `env.HOTLENS_POLL_SECRET`；缺失配置 503。
- 校验复用规格 §6.1 规则；条目校验口径对齐 `worker/src/index.ts:516-525`。
- 成功 ack 写 R2：不可变快照键 + current 键；内容哈希用既有 `hashItems` 同口径。
- `index.ts` 路由段在既有 `/admin/snapshot` 分发之后、webhook 分发之前插入 `/internal/*`；不改变既有分支顺序。
- 错误响应：`{error:true, status, msg}`；409/404 语义按 DO 结果映射。

- [ ] **Step 4: 运行确认通过**

Run: `node --import tsx --test test/internal-api.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交（执行阶段）**

```bash
git add worker/src/internal-api.ts worker/src/index.ts test/internal-api.test.ts
git commit -m "feat(worker): authenticated internal tasks poll, claim, and ack API"
```

### Task 4: 云端 Cron 调度器与 wrangler 绑定

**Files:**
- Create: `worker/src/tasks-dispatcher.ts`
- Modify: `worker/src/index.ts`（新增 `scheduled` 导出）
- Modify: `worker/wrangler.toml`（DO 绑定 + crons）
- Create: `test/tasks-dispatcher.test.ts`

**Interfaces:**
- Consumes: Task 2 DO；Task 3 R2 写辅助；覆盖门 eligible 集合；上游 `GET https://api.tophubdata.com/nodes/:hashid`。
- Produces:
  - `classifyUpstream(result: { ok: boolean; status?: number; error?: string; items?: unknown[] }): FailureClass`
  - `dispatchScheduled(env: Env, now: number, upstreamFetch: (hashid: string) => Promise<UpstreamResult>): Promise<DispatchReport>`
  - `DispatchReport = { attempted: number; succeeded: number; fallback: Array<{ hashid, failure_class }> }`
  - Worker 导出 `default { fetch, scheduled(controller, env, ctx) }`。

- [ ] **Step 1: 写失败测试**

- 对 3 个 tophub 榜注入：一个 ok（200 + 非空 items）、一个 http 500、一个 network 异常。
- 断言：ok 榜走 R2 写路径；http/network 榜在 DO 创建 fallback 任务，`failure_class` 正确；`DispatchReport` 计数正确。
- 注入 schema 失败（JSON 畸形/items 空）→ `schema`；注册表/watchlist 外榜 → `coverage`，不调上游。
- 调度不调用 webhook 写路径；不写 KV 协调状态。

```ts
test("scheduled dispatch writes ok boards and creates fallback tasks", async () => {
  const report = await dispatchScheduled(env, 0, async (hashid) => {
    if (hashid === "OK") return { status: 200, data: { items: [{ title: "t", url: "https://example.com" }] } };
    if (hashid === "HTTP") return { status: 500 };
    throw new Error("connect ECONNREFUSED");
  });
  assert.equal(report.succeeded, 1);
  assert.equal(report.fallback.map((f) => f.hashid).sort().join(","), "HTTP,NET");
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --import tsx --test test/tasks-dispatcher.test.ts`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 实现调度器与绑定**

- `dispatchScheduled` 枚举覆盖门 eligible 的 tophub 榜；并发 4、单榜 45s 超时（对齐既有口径）；分类后 ok 走既有快照构建与 R2 写，非 ok 调 `DO.createTask` 写最小 fallback。
- `scheduled(controller, env, ctx)` 调 `dispatchScheduled(env, Date.now(), fetch)`；`ctx.waitUntil` 包裹；Cron 单次 15 分钟 wall-clock 上限内不追赶遗漏槽位。
- `wrangler.toml`：新增 `[[durable_objects.bindings]]`（binding `TASK_DO`，class 名 `HotlensTaskDO`）与 `[[durable_objects]]` 声明；`triggers.crons = ["0 0 * * *", "0 12 * * *"]`；既有 KV/R2 绑定不动。
- 上游认证：`Authorization: <TOPHUB_KEY>`，无 Bearer；key 从 Worker secret 读，不落代码。

- [ ] **Step 4: 运行确认通过**

Run: `node --import tsx --test test/tasks-dispatcher.test.ts && npm run typecheck:worker`
Expected: 测试 PASS；类型检查无错误。

- [ ] **Step 5: 提交（执行阶段）**

```bash
git add worker/src/tasks-dispatcher.ts worker/src/index.ts worker/wrangler.toml test/tasks-dispatcher.test.ts
git commit -m "feat(worker): scheduled cloud upstream dispatch with DO fallback tasks"
```

### Task 5: Mac 消费者与 Ego 脚本

**Files:**
- Create: `ops/ego-consumer.mjs`
- Create: `ops/ego/consumer-fetch.js`
- Create: `test/ego-consumer.test.mjs`

**Interfaces:**
- Consumes: Task 3 内部接口；既有 `ops/lib/snapshot-contract.mjs`（`buildSourceShard`、`canPublishShard`、`hashItems`）；既有 `ops/ego/rebang-targets.json`。
- Produces:
  - `fetchEligible(base: string, secret: string, source: string): Promise<TaskSummary[]>`
  - `claimTasks(base: string, secret: string, body: ClaimBody): Promise<ClaimResult[]>`
  - `runEgoFetch(target: Target, egoBin: string, home: string): Promise<RawBoard[]>`
  - `ackResult(base: string, secret: string, ack: AckBody): Promise<Response>`
  - `loadOrCreateConsumerId(home: string): string`
  - CLI：`node ops/ego-consumer.mjs --once [--dry]`；空列表退出 0；缺凭证退出 2。

- [ ] **Step 1: 写失败测试**

mock `fetch` 与 `execFileSync`，断言：
- 空 eligible 列表 → 退出 0，不调 claim。
- claim 响应只含部分 job_id；消费者只执行被 claim 的任务。
- Ego 抛错/超时 → 该任务 failed ack，`last_error` 记录错误；其他任务继续。
- 离线（fetch  reject）→ 不发 ack，退出非 0，不重试风暴。
- 凭证脱敏：写出的日志/产物不含 `HOTLENS_POLL_SECRET`/`INGEST_SECRET` 值；`consumer-id` 持久化到 `~/.hotlens/consumer-id`。
- 归一输出满足 `schema_version "2.0"`、category 匹配、条目 title/url 校验；失败榜不覆盖 good（沿用 reconcile 语义）。
- Ego 脚本静态检查：包含 `task.finish({ keep: [] })`，且在成功与错误路径可达（脚本结构断言：`finish` 调用位于末段且 `try/catch` 包裹主体）。

```js
test("consumer acks only claimed tasks and redacts secrets", async () => {
  const { exitCode, logs } = runConsumer({ eligible: ["j1", "j2"], claimed: ["j1"] });
  assert.equal(exitCode, 0);
  assert.ok(logs.every((l) => !l.includes("poll-secret")));
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --import tsx --test test/ego-consumer.test.mjs`
Expected: FAIL，脚本不存在。

- [ ] **Step 3: 实现消费者与 Ego 脚本**

- `ego-consumer.mjs`：
  - 入口解析 `--once`、`--dry`；未知参数退出 2（沿用 watchlist 脚本守卫模式）。
  - 从 `~/.hotlens/cf.env` 同源变量（shell 入口负责 source；脚本读 `process.env`）；缺 `HOTLENS_POLL_SECRET`/`HOTLENS_INGEST_URL`/`HOTLENS_INGEST_SECRET` 退出 2。
  - 轮询 GET `/internal/tasks?source=rebang&status=eligible`；POST `/internal/claims`；逐任务 `runEgoFetch` → `buildSourceShard` 同构 → 校验 → POST `/internal/acks`。
  - `--dry`：只抓取与归一，不写 R2、不 ack。
  - 日志只记 hashid、条目数、失败类别；secret 与 Authorization 头不打印。
  - 超时：单任务 Ego 240s（对齐既有 `rebang-fetch.mjs:64`）；子进程超时按 failed ack。
- `consumer-fetch.js`：
  - 单 `taskSpace`；按 targets 顺序 goto；`waitForSelector`/`waitForFunction` 口径沿用既有 `fetch-rebang.js:43-57`。
  - 产物写绝对路径 `~/.hotlens/consumer/consumer-latest.json`；Node ESM；绝对路径 import。
  - 主体 `try/catch`；`finally` 执行 `await task.finish({ keep: [] })`。
  - 解析复用 `ops/lib/xhs-item.mjs` 口径；不另起选择器。

- [ ] **Step 4: 运行确认通过**

Run: `node --import tsx --test test/ego-consumer.test.mjs`
Expected: PASS。

- [ ] **Step 5: 提交（执行阶段）**

```bash
git add ops/ego-consumer.mjs ops/ego/consumer-fetch.js test/ego-consumer.test.mjs
git commit -m "feat(ops): mac consumer polls internal tasks and runs ego with cleanup"
```

### Task 6: launchd 安装、卸载与环境样例

**Files:**
- Create: `ops/ego-consumer.plist`
- Create: `ops/ego-consumer-daily.sh`
- Modify: `ops/install.sh`
- Modify: `.env.example`

**Interfaces:**
- Consumes: Task 5 消费者脚本。
- Produces:
  - plist label `ai.hotlens.ego-consumer`；`StartInterval = 300`；`RunAtLoad = false`；ProgramArguments 指向 `~/.hotlens/ego-consumer-daily.sh`。
  - shell 入口：`source ~/.hotlens/cf.env`（`set -a`）→ 校验凭证 → `node ~/.hotlens/ego-consumer.mjs --once`；退出码透传。
  - `install.sh` 复制消费者 mjs、shell、Ego 脚本到 `~/.hotlens/`（不用软链，规避 TCC）；卸载步骤在脚本注释/手册中给出 `launchctl bootout`。

- [ ] **Step 1: 写失败测试**

测试 `test/ego-consumer-plist.test.mjs`（并入 Task 5 测试文件或新建）：
- plist 可被 `plistlib`/XML 解析；label、StartInterval 300、ProgramArguments 正确。
- shell 脚本包含 `source ~/.hotlens/cf.env`、`set -a`、`--once`；不含 secret 值。
- `.env.example` 含 `HOTLENS_POLL_SECRET=` 占位名，无示例值。

- [ ] **Step 2: 运行确认失败**

Run: `node --import tsx --test test/ego-consumer-plist.test.mjs`
Expected: FAIL，plist 不存在。

- [ ] **Step 3: 实现安装件**

- plist 字段对齐既有 `ai.hotlens.*` 风格；标准输出/错误重定向到 `~/.hotlens/consumer-out.log`、`consumer-err.log`。
- `install.sh` 扩展复制清单；不动既有四个任务的同步逻辑。
- `.env.example` 仅新增变量名注释；不写默认 secret。

- [ ] **Step 4: 运行确认通过**

Run: `node --import tsx --test test/ego-consumer-plist.test.mjs`
Expected: PASS。

- [ ] **Step 5: 提交（执行阶段）**

```bash
git add ops/ego-consumer.plist ops/ego-consumer-daily.sh ops/install.sh .env.example
git commit -m "feat(ops): install launchd consumer with 5-minute poll interval"
```

### Task 7: 凭证矩阵、轮换与运行手册

**Files:**
- Create: `docs/ops-cloud-mac-runbook.md`

**Interfaces:**
- Consumes: 全部已落地凭证名与接口路径。
- Produces: 手册章节：凭证矩阵（用途/变量名/落点/是否入库）、轮换步骤（`cf.env` 与 Worker secret 同步，避免静默 401）、健康检查口径、日志位置、常见失败分类对照。

- [ ] **Step 1: 写失败测试（文档存在性检查）**

`test/docs-runbook.test.mjs`：手册存在；包含凭证矩阵表、`HOTLENS_POLL_SECRET`、回滚只关调度/消费者、「绝不恢复 Webhook」声明；不含任何 secret 样例值。

- [ ] **Step 2: 运行确认失败**

Run: `node --import tsx --test test/docs-runbook.test.mjs`
Expected: FAIL，手册不存在。

- [ ] **Step 3: 撰写手册**

- 凭证矩阵：`TOPHUB_KEY`（云端 Worker secret）、`HOTLENS_POLL_SECRET`（Mac↔Worker）、`HOTLENS_INGEST_SECRET`（内部写）、`HOTLENS_INGEST_URL`、`CF_TOKEN`（legacy 回退）；webhook 密钥在退役阶段移除。
- 轮换：本地 `cf.env` 0600；Worker 侧 secret 同步更新；漏改其一将静默 401（既有教训）。
- 健康检查：`/health/ready`、`/internal/tasks` 计数、消费者日志与退出码。
- 失败分类对照：network/http/timeout/schema/coverage 与上游错误码（含 `100300` 余额不足假失败、`100202` IP 限制）。

- [ ] **Step 4: 运行确认通过**

Run: `node --import tsx --test test/docs-runbook.test.mjs`
Expected: PASS。

- [ ] **Step 5: 提交（执行阶段）**

```bash
git add docs/ops-cloud-mac-runbook.md test/docs-runbook.test.mjs
git commit -m "docs: credential matrix, rotation, and health check runbook"
```

### Task 8: Webhook 退役顺序与回滚清单（文档先行）

**Files:**
- Modify: `docs/ops-cloud-mac-runbook.md`（退役阶段章节）
- Create: `docs/reports/hotlens-webhook-decommission-checklist-2026-12-09.md`

**Interfaces:**
- Consumes: 规格 §10 退役/回滚顺序。
- Produces: 分步清单：双跑期观察项 → 覆盖验证 → 外部取消订阅 → Worker 移除 webhook 路由/secret → 内部写 API 保留；回滚步骤（`crons: []`、卸载消费者、不恢复 Webhook）；残留订阅风险声明。

- [ ] **Step 1: 写失败测试**

检查清单文档：包含 5 个退役阶段编号步骤；回滚章节明确「不重新注册回调」；列出保留的内部写 API 路径；无自动化代码移除步骤提前执行。

- [ ] **Step 2: 运行确认失败**

Run: `node --import tsx --test test/webhook-decommission.test.mjs`
Expected: FAIL，清单不存在。

- [ ] **Step 3: 撰写清单**

- 双跑期：云端 cron + 消费者在线，webhook 仍接收；读侧仲裁不变。
- 覆盖验证：观察窗口内覆盖门达标；NOT MET/BLOCKED 如实记录。
- 外部停用：上游控制台取消订阅/回调（人工；当前状态未验证）。
- Worker 退役：移除 webhook 路由、处理器、secret 绑定；`v2/webhook/...` 转只读归档。
- 保留：`/admin/snapshot/*`、`/internal/acks`。
- 回滚：`triggers.crons: []`；`launchctl bootout` 消费者；不 purge 任务、不迁数据；**绝不恢复 Webhook**。

- [ ] **Step 4: 运行确认通过**

Run: `node --import tsx --test test/webhook-decommission.test.mjs`
Expected: PASS。

- [ ] **Step 5: 提交（执行阶段）**

```bash
git add docs/ops-cloud-mac-runbook.md docs/reports/hotlens-webhook-decommission-checklist-2026-12-09.md test/webhook-decommission.test.mjs
git commit -m "docs: staged webhook decommission and non-webhook rollback checklist"
```

### Task 9: 真实 Ego dry-run 验证与覆盖门结论回填

**Files:**
- Modify: `docs/reports/hotlens-coverage-gate-2026-12-09.md`（实测结论回填）
- Create: `docs/reports/hotlens-cloud-mac-verification-2026-12-09.md`

**Interfaces:**
- Consumes: Task 1 覆盖门；Task 5 消费者；本机 ego-browser v2.2.1。
- Produces: 实测证据：ego 版本与指南结尾标记；一次 `--dry` 消费者循环结果；task space 残留检查；覆盖门 MET/NOT MET/BLOCKED 最终清单；未验证项清单。

- [ ] **Step 1: Ego 环境实测**

Run:
```bash
which ego-browser; echo "exit=$?"
PATH="$HOME/.local/bin:$PATH" ego-browser skill 2>&1 | tail -3
PATH="$HOME/.local/bin:$PATH" ego-browser skill 2>&1 | grep -c "end of guide"
```
Expected: 默认 PATH 退出 1；指南结尾 `end of guide v2.2.1`；计数 1。记录版本号与命令输出到验证报告。

- [ ] **Step 2: 消费者 dry-run**

Run:
```bash
node ops/ego-consumer.mjs --once --dry
```
Expected: 对现有 rebang targets 完成解析并写本地产物；无 R2 写入；无 ack。记录每榜条目数、失败榜与 `last_error`。

- [ ] **Step 3: 残留空间检查**

Run: `PATH="$HOME/.local/bin:$PATH" ego-browser nodejs -e 'console.log(typeof taskSpace)'`（仅确认 API 全局存在）；检查 dry-run 后无残留 task space（按 Ego 提供的空间列表/进程清单手段；无官方清单手段则标未验证）。

- [ ] **Step 4: 回填覆盖门报告**

- MET：本机 dry-run 实测可执行的榜；NOT MET：配置存在但实测未通过；BLOCKED：无可执行路径。
- 不得把配置存在写成已实测通过；未覆盖榜不得声称 34/34 兜底。

- [ ] **Step 5: 写验证报告**

报告含：环境实测命令与输出摘要、dry-run 结果、回归基线（Task 10）、逐项未验证项（托管无头浏览器、IP 限制、密钥生效、唤醒补跑、告警通道、长期成本）。

- [ ] **Step 6: 提交（执行阶段）**

```bash
git add docs/reports/hotlens-coverage-gate-2026-12-09.md docs/reports/hotlens-cloud-mac-verification-2026-12-09.md
git commit -m "docs: real ego dry-run evidence and final coverage gate verdict"
```

### Task 10: 全量回归与最终验收

**Files:**
- Modify: `docs/reports/hotlens-cloud-mac-verification-2026-12-09.md`（回归结果回填）
- 无新业务文件；必要时修正前述任务的测试或实现。

**Interfaces:**
- Consumes: 全部前序任务。
- Produces: 全量基线通过记录；最终验收对照规格 §12.3 的 8 条门槛；遗留未验证项清单。

- [ ] **Step 1: 静态回归**

Run:
```bash
npm test
npm run build
npm run typecheck:worker
npm run check:registry
```
Expected: 全量通过；既有 Brief、CSP、复制、公开文案、Worker/data contract、registry 生成检查无倒退。

- [ ] **Step 2: 对照验收门槛**

逐条核对规格 §12.3：Cron 表达式、覆盖门、R2 写入与 fallback、消费者闭环、离线恢复、公开兼容、secret 治理、Webhook 退役/回滚路径；未达标项标 NOT MET，不写成通过。

- [ ] **Step 3: 保护文件与工作区核对**

Run:
```bash
git status --short
git diff -- "海外用户体验报告-2026-12-03.md"
```
Expected: 保护文件无 diff、未暂存；UI Task 6 文件保持未提交状态，不被本计划提交。

- [ ] **Step 4: 回填最终报告并提交**

```bash
git add docs/reports/hotlens-cloud-mac-verification-2026-12-09.md
git commit -m "docs: final regression sweep and acceptance record"
```

## Self-Review

- **Spec coverage**：规格 §2.1 九项目标逐项映射到 Task 2（lease/fencing/幂等）、Task 3（校验/认证）、Task 4（云端调度/fallback）、Task 5（消费者/Ego 收尾/离线）、Task 6（5 分钟轮询）、Task 7（secret 治理）、Task 8（Webhook 退役/回滚）；覆盖门 Task 1；真实 Ego 验证 Task 9。
- **Placeholder scan**：计划无 TBD/TODO；每个代码步骤含具体文件、接口签名与命令；测试断言给出具体字段。
- **Type consistency**：`job_id`、`fencing_token`、`consumer_id`、`failure_class`、`status`、`result_ref`、`content_hash`、`next_attempt_at`、`lease_deadline`、`max_attempts` 在 Task 2/3/5 命名一致；`HOTLENS_POLL_SECRET` 全程统一。
- **未覆盖项**：托管无头浏览器/第三方 rebang 数据源属反例替代，不在本计划实现；主动告警通道列为未满足项，不新建通知渠道。
