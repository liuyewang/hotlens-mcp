# HotLens 云端主动 API + 本机 Ego 消费架构补充规格

- 日期：2026-12-09（Asia/Shanghai，信息时点 2026-12-09）
- 状态：架构已获用户书面批准；本文为补充书面规格，不重写已批准的 UI 规格
- 基线：`main` `66150d6`；npm `0.10.1`
- 兼容边界：本规格只新增「云端定时主动采集 + 本机认证轮询消费」的内部链路。既有 `/brief` 阅读层级、公开快照字段契约、`/boards` 页面、公开 manifest、账号/社交后端边界均不变；兼容边界以 `docs/superpowers/specs/2026-12-04-hotlens-independent-boards-design.md` 为准，本文不修订该文档。
- 约束：本文档阶段不写业务代码、不部署、不 commit；避免与进行中的 UI Task 6 提交交叉。
- 保护文件：`海外用户体验报告-2026-12-03.md` 不读取、不修改、不暂存、不上传（SHA-256 基线 `76667a28de154742ea24ec2b4b7d9fd54cf5c1ec26af0bbea2baf95ddc6bc629`）。

## 1. 现状（直接证据）

### 1.1 现有两条写入路径（不可混为一谈）

- **上游 Webhook 写入**：tophub 平台 POST 推送，Worker 认证后落 R2 `v2/webhook/deliveries/{id}.json`（不可变，保留 7 天）与 `v2/webhook/boards/{hashid}/current.json`。证据：`worker/src/index.ts:383`、`:457-564`、`:528-545`。
- **自有快照写入**：本机 collector 经 `POST /admin/snapshot/{watch|rebang}`（Bearer `HOTLENS_INGEST_SECRET`）落 R2 `v2/snapshots/{source}/{run_id}.json` 与 `v2/sources/{source}/current.json`。证据：`worker/src/index.ts:844-891`、`:980-981`。
- 两者同属 R2 bucket `hotlens-data`（`worker/wrangler.toml:21-23`），前缀、语义、新鲜度仲裁角色不同。
- 读侧逐榜比较有效 `source_fetched_at` / `received_at`，较新者获胜；未来时间不能获胜；平局保留 webhook。证据：`worker/src/index.ts:585-601`、`:603-671`、`:701-762`。

### 1.2 现有调度与采集出口

- 本机 launchd 四个已加载任务：`ai.hotlens.watchlist`（北京 21:00/22:00，脚本内判纽约 09:00）、`ai.hotlens.rebang`（07:10/13:10/19:10/23:50）、`ai.hotlens.archive`（09:10）、`ai.hotlens.webhookstats`（23:50，RunAtLoad）。证据：审计 §4.1；plist 实际内容。
- Worker 无 `scheduled` 导出，`wrangler.toml` 无 `[triggers]`/cron 段。证据：`worker/src/index.ts:1221-1236`；`worker/wrangler.toml`。
- 付费出口仅两处：本机 watchlist 调 tophubdata；上游已配置的 webhook 推送。证据：审计 §1、§3.1。
- 注册表共 34 榜：31 tophub + 3 rebang。证据：`registry/boards.json`（脚本统计 `total: 34`，`{tophub: 31, rebang: 3}`）；`ops/watchlist.json` 31 条 tophub；`ops/ego/rebang-targets.json` 3 条（小红书 `L4MdA5ldxD`、拼多多 `ARe1QZ2e7n`、公众号 `WxPub00001`）。
- rebang 三榜必须留在本机：CF Worker 无本地浏览器，GitHub Actions 为 `ubuntu-latest`，无 macOS runner；`rebang-fetch.mjs:29-30` 硬编码本机 `~/.local/bin/ego-browser` 与本机脚本路径。证据：审计 §4.4。

### 1.3 现有契约与失败语义

- 自有快照信封：`schema_version "2.0"`、`category === source`、`run_id` 格式校验；榜单 registry 归属必须匹配；非法返回 422。证据：`worker/src/index.ts:872-881`。
- 单榜失败沿用 last-good，标 `degraded/stale`，不用上传时间冒充新数据；整片成功率 ≥ 0.7 才覆盖线上 last-good。证据：`ops/lib/snapshot-contract.mjs:10-48`、`:73-76`；`ops/snapshot-watchlist.mjs:144-155`；`ops/rebang-fetch.mjs:86-100`。
- 采集器、Worker 均无内部重试；唯一重试是 npm/Registry 发布 3 次（非采集链路）。证据：审计 §6.3。
- 当前无主动告警通道：无 Telegram/钉钉/Slack/邮件/webhook 通知代码；只有 launchd 日志、退出码、人工验收。证据：审计 §6.5；`docs/08-项目总览与运维手册.md:233` 待办。

### 1.4 Ego 本机实际状态（2026-12-09 实测，未编造命令）

- 默认 PATH 下 `which ego-browser` 退出码 1，命令不存在。
- 软链存在：`~/.local/bin/ego-browser` → `~/.local/share/ego/active_version_dir/Helpers/ego-browser`。
- `PATH="$HOME/.local/bin:$PATH" ego-browser skill` 成功输出使用指南 **v2.2.1**，结尾标记为 `[ego-browser:skill] end of guide v2.2.1`；该命令只打印指南，**没有启动任何 task space**。
- 既有 Ego 子进程模式：`execFileSync(EGO_BIN, ["nodejs"], { input: readFileSync(EGO_SCRIPT), timeout: 240_000, stdio: ["pipe","pipe","inherit"] })`。证据：`ops/rebang-fetch.mjs:58-69`。
- Ego 脚本既有收尾：`await task.finish({ keep: [] })`，主动关闭 task space。证据：`ops/ego/fetch-rebang.js:163`。
- Ego 运行约束（指南原文要点）：脚本运行在 Node.js ESM，不是页面环境；不继承 shell 环境变量；读写文件必须用绝对路径；不得 import Playwright 或另起浏览器；只使用 TaskSpace / Page / FileChooser / mouse / keyboard 指南列出的 API；指南未覆盖的操作用 `page.evaluate()` 或 `page.cdp()`，不得猜测 `locator()`、`getByRole()`、`context()`、`expect()`、`route()` 等方法。

### 1.5 官方文档研究结论（2026-12-09 当日读取，URL 保留于 §13）

- **Queues 投递**：默认 at-least-once，不保证顺序；生产者发送请求体仅 `body`/`contentType`/`delaySeconds`，**不能指定自定义稳定消息 ID**；系统消息 ID 是临时/易失标识；官方幂等建议由应用侧自生成唯一 ID 作为去重键。
- **Queues 租约**：push 无显式租约；pull 提供 `visibility_timeout_ms` + `lease_id`，但消息不绑定特定消费者，无 owner 身份、无 fencing token；超时后存在双重确认宽容路径。
- **原子 claim/租约最小可行方案**：**Durable Objects**（事务性强一致存储、全局唯一实例、单线程串行化、Alarms 定时唤醒）。KV 官方明示不适合原子操作或单事务读写；R2 仅提供单对象条件写，无多键 CAS 事务与租约续约原语。
- **R2 边界**：读-after-write 强一致，可存 last-good 快照/原始 blob、create-once 幂等记录；负读（404）在飞写期间不具终局性。
- **Queues pull 模型**：外部 HTTP 客户端用 CF API Token 调 `POST /accounts/{account}/queues/{queue_id}/messages/pull` 再按 `lease_id` ack/retry；这与「Mac 调用自建 Worker 暴露的自定义内部 HTTP 接口」**不是同一模型**——后者 Queues 平台不感知消费进度、租约与重试。
- **Cron**：触发按 UTC 五字段 Quartz 语法；触发变更传播最长 15 分钟；单次 Cron 调用 wall-clock 上限 15 分钟；错过事件是否补跑、平台层是否自动重试，官方文档未记载（未验证）。
- **回滚**：`triggers.crons: []` 移除全部 Cron 触发；关闭消费者不会自动 purge 队列消息；官方文档未记载「停止消费者/调度器会自动回滚或恢复外部 Webhook 订阅」。

## 2. 目标与非目标

### 2.1 目标（已批准硬要求）

1. **云端主动调度**：Worker Cron 每日 00:00 / 12:00 UTC（北京 08:00 / 20:00）主动调上游 API，不依赖上游 Webhook 触发。
2. **失败落自有存储**：主动 API 在网络 / HTTP / 超时 / schema / coverage 任一环节失败时，在 HotLens 自有存储（DO 任务表）写**最小 fallback 任务**，不把失败抛给上游重试，也不伪造成功数据。
3. **本机认证轮询消费**：Mac 经认证的内部 HTTP 接口轮询；launchd 建议 5 分钟间隔；claim 带租约；只抓失败范围（fallback/积压范围），不重复抓云端已成功的榜。
4. **Ego 真实语法与收尾**：Mac 侧 Ego 调用使用真实指南语法；成功、失败、超时所有路径最终都执行 `task.finish({ keep: [] })`，不留 task space。
5. **输出契约一致**：消费者输出沿用既有 normalize / schema v2.0 / coverage 口径；成功后经既有内部写路径写 R2（KV 仅 legacy 回退）并 ack。
6. **任务可靠性**：job id 幂等；lease 租约；retry 指数退避；max attempts 上限；部分 board 失败不得覆盖 good 榜。
7. **离线与恢复**：Mac 离线期间任务保持 pending；last-good 标 stale/degraded；恢复后只补未过期任务。
8. **Secret 治理**：本地 secret 0600（Keychain 为可选后续迁移）；secret 不入库、不进日志；各密钥独立，不复用上游 provider key。
9. **Webhook 退役与保留写接口**：最终停用上游 Webhook 订阅，但保留内部快照写 API；回滚只关新调度/消费者，**绝不恢复 Webhook**。

### 2.2 非目标

- 不做登录、跨设备同步、点赞/评论/关注/通知或账号后端（沿用 UI 规格边界）。
- 不为本架构新增付费上游调用；不新增未经字段验证的抓取请求；不猜测上游端点。
- 不改变 `/brief` 响应契约、公开快照既有字段、`/boards` 页面行为与公开 manifest 结构。
- 不在本阶段引入第三方通知渠道；不做托管侧无头浏览器或 rebang 第三方数据源（见 §11 反例替代）。
- 不把协调状态放进 KV；不把 R2 当分布式锁或 lease 登记表。
- 不迁移、不清空历史 R2/KV 数据；不做数据迁移脚本。

## 3. 组件与文件边界

### 3.1 新增组件

| 组件 | 职责 | 落点 |
|---|---|---|
| Cron 调度器 | Worker `scheduled` 入口；到点对注册表内可云端覆盖的榜主动调上游；分类成功/失败；成功走既有写路径，失败写 fallback 任务 | `worker/src/index.ts`（新增 `scheduled` 导出与调度模块）；新增 `worker/src/tasks-dispatcher.ts` |
| 任务协调 DO | 按 source 唯一实例持有任务表；原子 claim/lease、fencing 版本、状态机转移、重试退避与 attempts、Alarms 租约回收 | 新增 `worker/src/tasks-do.ts`；wrangler 绑定 `TASK_DO` |
| 内部 HTTP 接口 | Mac 认证轮询、claim、ack；统一 schema/归属/尺寸校验；成功写 R2 并幂等记录 | `worker/src/index.ts` 路由段；新增 `worker/src/internal-api.ts`；复用既有 `worker/src/registry.ts` |
| Mac 消费者 | 轮询 → claim 失败范围 → 调 Ego → normalize 到既有契约 → 校验 → ack；离线退出；日志脱敏 | 新增 `ops/ego-consumer.mjs`；Ego 脚本新增 `ops/ego/consumer-fetch.js`（或复用/扩展 `fetch-rebang.js`，见 §7.3） |
| 覆盖门脚本 | 对比注册表 / watchlist / rebang targets，产出每榜可执行路径与 MET / NOT MET / BLOCKED 报告；不新增猜测端点 | 新增 `scripts/coverage-gate.mjs`；报告 `docs/reports/hotlens-coverage-gate-2026-12-09.md` |
| launchd 安装 | 消费者 plist、运行时副本同步、环境 0600、卸载入口 | 扩展 `ops/install.sh`；新增 `ops/ego-consumer.plist`、`ops/ego-consumer-daily.sh`（命名以实施计划为准） |
| 测试与报告 | 纯契约、DO 状态机、内部接口、消费者离线/Ego 收尾、覆盖门、回归基线 | `test/` 下新增 `tasks-do.test.ts`、`internal-api.test.ts`、`ego-consumer.test.mjs`、`coverage-gate.test.mjs`；证据报告入 `docs/reports/` |

### 3.2 修改边界

- `worker/wrangler.toml`：新增 DO 绑定与 `triggers.crons`；不改动既有 `BRIEFS` / `SNAPSHOTS` 绑定语义。
- `worker/src/index.ts`：新增 `/internal/*` 路由与 `scheduled` 导出；既有 webhook 处理器、`/admin/snapshot/*`、读侧仲裁、`/v1/*` 路由行为不变。
- `ops/install.sh`：按既有「复制到 `~/.hotlens`，不用软链」模式同步消费者脚本与 Ego 脚本；不改变既有四个任务的同步流程。
- `.env.example`：只新增内部接口密钥变量名（无值、无示例 secret）。

### 3.3 明确不改

- `site/` 全部前端、`site/brief.js`、公开 API 响应既有字段、`src/sources/*` MCP 运行时适配器、既有 R2/KV 键结构。
- 既有 `ops/snapshot-watchlist.mjs`、`ops/rebang-fetch.mjs` 的采集与发布闸门语义；消费者复用其契约辅助函数，不复制一份独立 normalize。
- 保护文件（§0 抬头）。

## 4. 数据流

### 4.1 云端主动采集（tophub 范围）

```text
Cron 00:00 / 12:00 UTC
  └─ scheduled(controller, env, ctx)
       ├─ 读取注册表内 source=tophub 且在 watchlist 配置内的榜（覆盖门限定）
       ├─ 逐榜 GET https://api.tophubdata.com/nodes/{hashid}（Authorization: TOPHUB，无 Bearer）
       │    分类：ok / network / http / timeout / schema / coverage
       ├─ ok：按既有信封构建快照 → 既有内部写路径写 R2（snapshot + current）
       └─ 非 ok：DO 内部方法写最小 fallback 任务（pending），记录失败类别与 last_error
```

- 并发与超时沿用既有口径：并发 4、单榜 45s 超时（`ops/snapshot-watchlist.mjs:21-22`、`:47-77`）；Cron 单次 wall-clock 上限 15 分钟（官方 limits），超出部分进入下一轮，不在本轮追赶。
- Cron 错过是否补跑官方未记载（未验证）；本架构不假设平台补跑。

### 4.2 本机消费（fallback / 积压范围）

```text
launchd（5 分钟间隔）
  └─ ops/ego-consumer.mjs --once
       ├─ GET  /internal/tasks?source=rebang&status=eligible   （Bearer HOTLENS_POLL_SECRET）
       ├─ POST /internal/claims   {consumer_id, source, job_ids[], lease_ms}
       │     → DO 原子 claim：返回 fencing_token、lease_deadline、attempts、next_attempt_at
       ├─ 对每个被 claim 的任务：
       │     ├─ execFileSync ego-browser nodejs（输入消费者 Ego 脚本，timeout 240s）
       │     ├─ Ego 内：taskSpace → goto 目标 → 解析 → 写绝对路径产物 → finally task.finish({keep:[]})
       │     ├─ 归一到既有 buildSourceShard 契约（schema 2.0 / counts / boards）
       │     ├─ 覆盖门与 schema 校验：hashid 归属、items 数组、title/url、尺寸上限
       │     └─ POST /internal/acks {consumer_id, fencing_token, job_id, status, schema_version, run_id, boards, last_error?}
       ├─ 成功 ack：DO 标记 succeeded，R2 写不可变快照 + last-good；幂等去重
       └─ 失败 ack：DO 记录 failed/attempts；租约到期由 Alarm 回收；达 max attempts 后置 failed（dead）
```

- 消费者**只消费 eligible（pending / 租约过期未 ack）任务**；云端已成功的榜不进入本机队列。
- 本机离线（关机/睡眠/断网）时：消费者不运行，任务保持 pending；线上 last-good 继续按既有 stale/degraded 规则展示；恢复后仅补未过 TTL 的任务。
- 消费者身份：本机持久化 `~/.hotlens/consumer-id`（随机 UUID），每次 claim 带上；DO 据此识别 owner 并做 fencing。

### 4.3 读侧

- 公开读路径不变：`/v1/boards/:hashid`、`/v1/snapshot/:category`、`/v1/catalogue`、`/brief` 继续由既有 freshest-valid 仲裁选取有效来源。
- Webhook 退役后，来源集合为：云端主动快照（tophub）+ 本机 Ego 快照（rebang）；仲裁规则与未来时间拒绝规则不变。

## 5. DO 状态机、lease、fencing 与幂等

### 5.1 任务记录结构（DO 事务存储内）

```text
TaskRecord {
  job_id            // 稳定幂等键，见 §5.2
  source            // "watch" | "rebang"
  hashid
  failure_class     // network|http|timeout|schema|coverage|null
  status            // pending | claimed | succeeded | failed | expired
  owner_id          // claim 时的 consumer_id；未 claim 为 null
  fencing_version   // 每次 claim 递增；ack 必须匹配当前版本
  lease_deadline    // ISO；过期可被重新 claim
  attempts          // 已尝试次数
  max_attempts      // 默认 5，env 可配
  next_attempt_at   // 退避后的下次可 claim 时间
  result_ref        // 成功：R2 不可变快照键；失败：null
  content_hash      // 成功：条目内容 sha256（沿用 hashItems）
  last_error        // 最近错误消息（不含 secret）
  created_at, updated_at, finished_at
}
```

### 5.2 job id 与幂等

- `job_id = `${run_slot}:${source}:${hashid}``；`run_slot` 为云端调度槽位（北京时间日期 + `08` / `20` 槽位标识）。本机 fallback 任务由云端调度槽位派生，不自行生成跨槽位重复键。
- 同一 `job_id` 重复创建：返回已存在记录，不覆盖、不重复入队；已 `succeeded` 的记录拒绝再次处理。
- 幂等去重落在 DO 事务表；R2 侧另存 create-once 幂等记录（条件写），不依赖 Queues 系统易失 ID。

### 5.3 状态转移

| 转移 | 条件 | 动作 |
|---|---|---|
| pending → claimed | claim 请求原子 CAS；owner 与 fencing_version 写入；设 lease_deadline；attempts+1 | 仅当前无有效 owner 或租约过期可转移 |
| claimed → succeeded | ack 携带匹配 fencing；schema/归属/尺寸校验通过；R2 写成功 | 写 result_ref、content_hash、finished_at；释放租约 |
| claimed → failed | ack 显式 failed，或 attempts 达 max_attempts | 记 last_error；超 max 后置 failed（dead），不再回收 |
| claimed → expired | lease_deadline 到期未 ack（Alarm 扫描） | 释放 owner；若未超 max，回 pending 并按退避设 next_attempt_at；否则 failed |
| 任意 → succeeded | 幂等保护：仅未成功记录可转 succeeded | 重复成功 ack 返回已存在结果，不重写 last-good |

### 5.4 lease 与 fencing

- claim 为 DO 内单线程串行 CAS：同一 job_id 同一时刻只有一个有效 owner。
- 租约默认 `lease_ms = 300_000`（5 分钟，与轮询间隔对齐）；可由 claim 请求覆盖，上限不超过 12 小时（对齐官方 pull visibility 上限）。
- fencing：每次 claim `fencing_version += 1`；ack/结果写必须提交 `owner_id` 与 `fencing_version`，DO 校验不匹配即拒绝（409），防止旧 owner 租约过期后回写覆盖新 owner 结果。
- 租约回收由 DO Alarm 触发；Alarm 未触发期间，过期任务在下次 claim 时按 `lease_deadline` 惰性回收。

### 5.5 重试退避与上限

- 退避：`delay = min(24h, 30s * 2^(attempts-1))`，加 ±20% 抖动；`next_attempt_at = now + delay`。
- `max_attempts` 默认 5（env `TASK_MAX_ATTEMPTS` 可配）；达到后置 `failed`，不再自动回收。
- 退避算法在应用侧实现（官方：Queues 原生仅固定延迟，不内建指数/抖动退避）；本架构不依赖队列原生重试。

## 6. API 校验（内部接口）

### 6.1 统一校验规则

- 认证：`Authorization: Bearer <HOTLENS_POLL_SECRET>`；常量时间比较（沿用 `equalSecret` 模式，`worker/src/index.ts:434-439`）；缺失/不匹配返回 401。
- 信封：`schema_version === "2.0"`；`category === source`；`run_id` 匹配 `/^[A-Za-z0-9._-]+$/`；`boards` 为数组。
- 归属：每榜 `hashid` 必须在注册表，且 `registered.source` 与 source 匹配（watch→tophub，rebang→rebang）；不匹配 422。
- 条目：`title` 为字符串且 ≤2000；`url` 为字符串且 ≤8192，协议 `http/https`；非法条目 422（沿用 webhook 条目校验口径，`worker/src/index.ts:516-525`）。
- 尺寸：ack body ≤ 5MB；超出 413（沿用 ingest 上限，`worker/src/index.ts:862-865`）。
- 时间：`source_fetched_at` / `attempted_at` 必须为有效 ISO；未来时间不能作为获胜时间（沿用 `comparableSourceTime`，`worker/src/index.ts:585-588`）。
- 覆盖：ack 的榜必须落在覆盖门可执行集合内；门判定 NOT MET/BLOCKED 的榜不得通过内部接口写入。
- 响应：校验失败返回结构化错误（`error:true, status, msg`）；不回显 secret；日志只记 hashid、条目数、失败类别。

### 6.2 与既有 ingest 的关系

- 既有 `POST /admin/snapshot/{watch|rebang}` 保留为内部快照写 API（Webhook 退役阶段仍保留）。
- 新 `/internal/acks` 复用同一套校验与 R2 写入辅助；成功 ack 不绕过归属/闸门校验。
- 既有整片发布闸门（成功率 ≥0.7，`canPublishShard`）保留；消费者 ack 按单榜隔离，单榜失败不覆盖 good 榜；整片是否覆盖仍受闸门约束。

## 7. 内部认证接口与 Mac 消费者生命周期

### 7.1 接口清单（Worker，`/internal` 前缀）

| 方法 | 路径 | 用途 | 鉴权 |
|---|---|---|---|
| GET | `/internal/tasks?source=&status=eligible&limit=` | 列出可 claim 任务（pending/过期、未到 next_attempt_at 过滤后） | Bearer poll secret |
| POST | `/internal/claims` | 批量原子 claim；body `{consumer_id, source, job_ids[], lease_ms}`；响应 `{claims:[{job_id, fencing_token, lease_deadline, attempts, next_attempt_at}]}` | Bearer poll secret |
| POST | `/internal/acks` | 单任务结果上报；body `{consumer_id, fencing_token, job_id, status, schema_version, run_id, boards[], last_error?}`；成功写 R2 | Bearer ingest secret |
| GET | `/internal/tasks/:job_id` | 单任务状态查询（调试/健康检查） | Bearer poll secret |

- 所有内部接口不暴露给公开 CORS 读路径；`/internal/*` 不在 `/v1/*` 公开目录清单内。
- 接口形态是自建 Worker 自定义 HTTP，**不是** CF Queues pull REST API（选型理由见 §11.1）。

### 7.2 消费者进程生命周期

1. **启动**：launchd 到点拉起 `ops/ego-consumer.mjs --once`；脚本先 `source ~/.hotlens/cf.env`（0600），校验 `HOTLENS_POLL_SECRET`、`HOTLENS_INGEST_URL`、`HOTLENS_INGEST_SECRET`；缺失则退出码 2，不发起请求。
2. **轮询**：GET eligible 任务；空列表则正常退出码 0。
3. **Claim**：POST claims；仅处理响应中被 claim 的任务；未被 claim 的 job_id 不触碰。
4. **执行**：逐任务调 Ego；单任务失败不中断其他任务；错误进入该任务 ack 的 `last_error`。
5. **归一与校验**：输出经 `buildSourceShard` 同构处理；过 §6.1 校验；校验失败按 failed ack，不上传。
6. **Ack**：成功/失败均 ack；成功 ack 后 DO 记 succeeded 并写 R2。
7. **退出**：所有任务收尾后退出；无常驻进程、无长连接。
8. **离线**：断网/关机时进程不运行；不重试风暴；下次启动只拉 eligible。

### 7.3 Ego 脚本与收尾

- Ego 入口沿用 `execFileSync(EGO_BIN, ["nodejs"], { input: script, timeout: 240_000 })`；`EGO_BIN` 默认 `~/.local/bin/ego-browser`，支持 `EGO_BIN` 环境变量覆盖；脚本内先把 `$HOME/.local/bin` 前置到 PATH 解析（对应 §1.4 实测：默认 PATH 找不到）。
- 脚本内 `taskSpace(...)` 创建一个任务空间；所有目标页在同一空间内 goto；**无论成功、抛错、超时，最后路径都执行 `await task.finish({ keep: [] })`**。消费者脚本在子进程超时/非零退出时，也确认无残留空间（验收命令见 §10）。
- 产物写绝对路径（`~/.hotlens/consumer/`）；不读 shell 继承环境；需要的输入（目标 URL、hashid、路径）直接写进脚本输入或经文件传入。
- 解析口径沿用既有 `ops/ego/fetch-rebang.js` 与 `ops/lib/xhs-item.mjs`；不另起一套选择器体系。

### 7.4 凭证本地来源

- `~/.hotlens/cf.env`：mode 600，`set -a` 导出；包含 `HOTLENS_POLL_SECRET`、`HOTLENS_INGEST_URL`、`HOTLENS_INGEST_SECRET`、`TOPHUB_KEY`（云端迁移后云端侧持有）、`CF_TOKEN`（legacy 回退）。
- 项目 `.env` 仅 gitignored 本地覆盖；launchd 受 TCC 限制读不到 `~/Documents` 下 `.env`，运行配置以 `~/.hotlens/cf.env` 为准（既有教训，`docs/08:173-175`）。
- Keychain：当前代码无任何 Keychain 调用（审计 §3.3）；本阶段保持 0600 文件，Keychain 迁移列为后续可选项，不在本架构内实现。
- 日志/出库禁止：Authorization 头、secret 值、上游 key 不得出现在日志、错误消息、R2 记录或产物文件中。

## 8. 存储与隐私边界

### 8.1 落点划分（按官方一致性边界）

| 数据 | 落点 | 禁忌 |
|---|---|---|
| 任务状态、owner、lease、fencing、状态机、attempts、退避 | **DO** 事务存储 | 不落 KV；不写 R2 当锁表 |
| last-good 快照、不可变快照 blob、create-once 幂等记录 | **R2**（既有前缀） | 负读 404 不视为终局；自定义域名+缓存会放松一致性，Worker/S3 API 不经缓存 |
| 英文简报、legacy 快照分片、历史 webhook 账 | **KV**（既有 `BRIEFS`，只读回退） | 本架构不在 KV 新增协调状态 |
| 消费者本地身份、运行报告、Ego 产物 | 本机 `~/.hotlens/` | 不上传 secret；运行报告可含 hashid 与条目数，不含凭证 |

### 8.2 既有 R2 前缀沿用

- `v2/snapshots/{source}/{run_id}.json`（不可变）、`v2/sources/{source}/current.json`（last-good）。
- `v2/webhook/...` 在 Webhook 退役前保留读写；退役后只读归档；不删除历史对象。
- DO 任务记录的持久化备份为可选：dead 任务摘要可写 R2 `v2/tasks/...`，不作为协调状态来源。

### 8.3 隐私

- 不引入 analytics、第三方字体、分享 SDK；不采集账号信息。
- 公开响应不暴露内部 source 枚举、采集目标、owner、consumer_id、lease/fencing、delivery/ledger 字段。
- 原始 CDN 图片直连的暴露边界沿用 UI 规格 §8；本架构不新增图片代理或第三方请求。

## 9. 失败、告警与覆盖门

### 9.1 失败分类与隔离

- 云端主动 API 失败类别：`network`（连接/DNS/Abort/超时异常）、`http`（非 2xx）、`timeout`（AbortController 中止）、`schema`（JSON 解析/形状/条目校验失败）、`coverage`（注册表/watchlist 配置缺失或不匹配）。
- 单榜失败隔离：失败榜沿用 last-good 并标 `degraded/stale`；**不得用本轮失败空榜覆盖 good 榜**；整片覆盖仍受 0.7 闸门约束。
- 余额不足假失败（上游 `100300 InsufficientFunds`）外形近似空榜，必须显式检查 `error`，不得当无数据（既有教训，`docs/06` 七.3）。

### 9.2 覆盖门（前置，诚实处理当前配置）

- 输入事实：注册表 34 榜；`ops/watchlist.json` 31 条 tophub；`ops/ego/rebang-targets.json` 3 条 rebang。
- 门脚本对每榜输出：`hashid / name / cloud_api: eligible|absent / ego: eligible|absent / executable: yes|no / reason`。
  - `cloud_api eligible`：在 watchlist 内且注册表归属 tophub。
  - `ego eligible`：在 rebang targets 内且目标 URL 已配置；Ego 可执行性须由本机 dry-run 实测确认，配置存在不等于可执行。
- **缺失目标不得伪造 URL、不得声称 34/34 兜底**；框架可实现，但未覆盖榜最终状态为 **NOT MET** 或 **BLOCKED**。
- 优先核对现有配置能否真实覆盖；不新增猜测端点，不为未配置榜补手写上游 URL。
- 当前名义映射（未实测前为待验证）：31 tophub 走云端 API；3 rebang 走 Ego。Ego 离线/失败/页面改版时，这 3 榜进入 pending/degraded，不伪造成功。
- 门报告状态：`MET`（路径已实测可执行）、`NOT MET`（配置存在但实测未通过）、`BLOCKED`（无任何可执行路径）。

### 9.3 告警（现状与边界）

- 现状无主动告警通道（审计 §6.5）；本架构不新建通知渠道。
- 新增可观察面：DO 任务计数（pending/claimed/failed/expired/dead）、消费者本地日志与退出码、`/health/ready` 暴露积压与降级计数（只读）。
- 告警链路列为未满足项：上线前若需要主动通知，须另起通知渠道设计；本规格不承诺失败会主动推送。

## 10. Webhook 停用顺序与回滚

### 10.1 退役阶段（双跑 → 验证 → 停用）

1. **双跑期**：云端 cron 与 Mac 消费者上线；上游 Webhook 仍接收并写 R2；读侧仲裁不变；观察覆盖门与新鲜度。
2. **覆盖验证**：在约定观察窗口内，云端+消费者对注册表可执行榜达到门要求；未覆盖榜按 NOT MET/BLOCKED 如实记录。
3. **外部停用**：在上游控制台取消/移除 Webhook 订阅与回调注册（外部人工操作；当前订阅名单、回调注册状态、密钥有效性仓库内未验证，审计 §2.3）。
4. **Worker 退役**：移除 webhook 路由与处理器、webhook secret 绑定；停止 webhook current 写入；`v2/webhook/...` 转只读归档。
5. **保留内部写 API**：`/admin/snapshot/*` 与 `/internal/acks` 继续作为本机/消费者写入口；公开快照写契约不变。

### 10.2 回滚

- 回滚动作：`triggers.crons: []` 移除新调度；停止/卸载 Mac 消费者 launchd 任务；DO 中未完成任务按保留期留存，不 purge、不做数据迁移。
- **绝不恢复上游 Webhook**：不重新注册回调、不重新启用 webhook secret 分支；回滚后若上游仍残留旧订阅，可能继续投递，该残留风险在官方文档无处置说明（未验证），退役步骤 §10.1-3 需在外部侧确认取消。
- 历史快照、KV 简报、R2 delivery 归档在回滚后保留；公开读路径回退到既有 last-good。

## 11. 选型对抗审查：为什么选 DO、不引入 Queues

### 11.1 不引入 Cloudflare Queues 的理由

1. **消费模型不匹配**：Mac 轮询的是自建 Worker 自定义 HTTP 接口，不是 Queues pull REST API；Queues 平台不感知该接口的消费进度、租约与重试（官方 §4.2）。用 Queues 反而需要再叠一层应用侧轮询适配。
2. **无应用 job id**：生产者不能在发送时指定稳定消息 ID，系统 ID 易失；本架构需要稳定 `job_id` 幂等，Queues 原生不提供（官方 §2.3）。
3. **无 owner fencing**：pull 租约不绑定消费者，无 owner 身份与 fencing token，超时后存在双重确认宽容路径；本架构需要旧 owner 过期后不得回写（官方 §2.4）。
4. **批量放大风险**：默认批次 all-or-nothing，一条失败整批重投；「独立 board 互不拖累」只能靠逐条显式 ack/retry，Queues 原生批次语义不降低该复杂度（官方 §2.5）。
5. **协调落点**：原子 claim/lease/状态机需要事务串行与 Alarms 回收，官方最小可行方案为 DO；KV 不适合原子操作，R2 无多键租约协调（官方 §3.1-3.2）。

### 11.2 方案存活判断

- **存活**：在「云端主动 API 覆盖 tophub、本机 Ego 仅消费 rebang fallback、协调状态落 DO、R2 存 blob、KV 仅 legacy 回退」的边界内，官方能力边界与已批准硬要求逐项对应，无官方能力缺口。
- 前提条件（未验证项落地前不得宣称全量兜底）：Worker secret 在 CF 侧生效；上游订阅/回调状态；本机唤醒补跑行为；DO 配额与 Alarm 可靠性；覆盖门实测结果。

## 12. 测试与上线验收

### 12.1 自动化测试（Node 纯函数 / 契约 / DO 单测）

- **DO 状态机**：pending→claimed 原子 claim；重复 claim 被拒；fencing 版本不匹配 ack 拒绝（409）；租约过期回收；退避 `next_attempt_at` 计算；max attempts 转 failed；成功幂等不重写 last-good。
- **内部接口**：401 缺/错 secret；422 信封/归属/条目非法；413 超大 body；成功 ack 写 R2 并返回 result_ref；unknown job_id 404。
- **消费者**：空轮询退出 0；claim 后只处理被 claim 任务；Ego 失败按 failed ack；离线不发请求；凭证脱敏（日志/产物不含 secret）；`consumer-id` 持久化读取。
- **覆盖门**：34 榜分类正确；absent 榜不出现在可执行集合；报告状态枚举 MET/NOT MET/BLOCKED；不生成猜测 URL。
- **回归基线**：现有全量测试 `npm test`、`npm run build`、`npm run typecheck:worker`、`npm run check:registry` 不得倒退；既有 Brief、CSP、复制、公开文案、Worker/data contract、build、registry 生成检查与 release smoke 保持通过。

### 12.2 真实 Ego 验证（非视觉证据门槛）

1. `PATH="$HOME/.local/bin:$PATH" ego-browser skill` 输出版本指南且结尾 `end of guide`；记录版本号（当前 v2.2.1）。
2. 一次 `--dry` 消费者循环：对现有 rebang targets 跑通解析与产物写出；确认 `task.finish({keep:[]})` 执行、无残留 task space。
3. 超时/失败路径：注入失败目标，确认子进程退出后无残留空间，错误进入 `last_error`。
4. 未实测项显式标 **未验证**：真实浏览器布局、系统分享、剪贴板权限、读屏、多设备；本机唤醒/睡眠补跑行为须在本机实测后才能写入结论。

### 12.3 上线验收门槛（全部实际通过）

1. Cron 配置为 `0 0 * * *`、`0 12 * * *`（UTC）；部署后 `scheduled` 触发有日志；Cron 单次不超 15 分钟 wall-clock。
2. 覆盖门报告：可执行榜与注册表一致；NOT MET/BLOCKED 榜清单与原因明确，无伪造 URL。
3. 云端成功榜写 R2；失败榜生成 fallback 任务且不覆盖 good last-good。
4. Mac 消费者 claim → Ego → ack 闭环跑通；成功快照入 R2；失败/超时路径收尾无残留空间。
5. 离线恢复后只补未过期任务；last-good stale/degraded 展示与既有规则一致。
6. 公开 `/brief`、`/boards`、`/v1/*` 响应与上线前兼容；无内部字段外泄。
7. Secret 仅存在于 0600 本地文件 / CF secret；仓库、日志、产物、R2 记录中无 secret 值。
8. Webhook 退役按 §10.1 顺序执行；内部写 API 保留可用；回滚路径验证为只关调度/消费者，不恢复 Webhook。

## 13. 官方文档出处（2026-12-09 读取）

| 主题 | URL | 页面更新日期 |
|---|---|---|
| Cron Triggers | https://developers.cloudflare.com/workers/configuration/cron-triggers/ | Nov 18, 2026 |
| Scheduled Handler | https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/ | Oct 17, 2026 |
| Queues 概览 | https://developers.cloudflare.com/queues/ | Apr 21, 2026 |
| Batching, Retries and Delays | https://developers.cloudflare.com/queues/configuration/batching-retries/ | Apr 21, 2026 |
| Dead Letter Queues | https://developers.cloudflare.com/queues/configuration/dead-letter-queues/ | Oct 12, 2026 |
| Pull consumers | https://developers.cloudflare.com/queues/configuration/pull-consumers/ | Jul 1, 2026 |
| Delivery guarantees | https://developers.cloudflare.com/queues/reference/delivery-guarantees/ | Apr 21, 2026 |
| How Queues Works | https://developers.cloudflare.com/queues/reference/how-queues-works/ | Apr 21, 2026 |
| Configure Queues | https://developers.cloudflare.com/queues/configuration/configure-queues/ | Apr 21, 2026 |
| Queues Limits | https://developers.cloudflare.com/queues/platform/limits/ | Oct 30, 2026 |
| Queues JavaScript APIs | https://developers.cloudflare.com/queues/configuration/javascript-apis/ | Jul 6, 2026 |
| How KV works | https://developers.cloudflare.com/kv/concepts/how-kv-works/ | Apr 21, 2026 |
| R2 Consistency model | https://developers.cloudflare.com/r2/reference/consistency/ | Nov 10, 2026 |
| What are Durable Objects | https://developers.cloudflare.com/durable-objects/concepts/what-are-durable-objects/ | Nov 21, 2026 |
| Choose a data or storage product | https://developers.cloudflare.com/workers/platform/storage-options/ | Nov 27, 2026 |

## 14. 二阶与三阶影响

1. **本机可用性依赖**：rebang 三榜的新鲜度绑定 Mac 开机/在线；离线即 degraded，而当前无主动告警，用户可能长期看到过期榜而无人发现。二阶：消费者积压与降级计数需要进入健康检查与人工巡检；三阶：若 Mac 不可用成为常态，需另找托管数据源。
2. **云端出口与密钥迁移**：tophub 调用搬到 Worker 后，出口 IP 变为 CF 边缘 IP，存在上游 IP 限制（`100202`）风险；上游 key 须进 Worker secret。二阶：需在 CF 侧确认密钥生效与出口 IP 策略；三阶：若被限，需回退本机出口或谈判白名单。
3. **DO 运维面新增**：新绑定带来配额、Alarm 可靠性、租约调优等新运维项；DO 负载与 limits 余量未测算。二阶：上线后需观察任务积压与 Alarm 触发；三阶：超限需扩存储或拆实例。
4. **双写路径一致性面**：云端主动写 + 本机 ack 写两条内部路径共用校验与闸门；隔离不全则可能出现失败空榜覆盖 good。二阶：契约测试必须覆盖部分失败隔离；三阶：分片闸门与单榜 reconcile 的语义需要持续对齐。
5. **新鲜度预期下移**：Webhook 退役后榜单改为每日两次主动刷新，实时性低于推送。二阶：公开文案不得暗示实时；三阶：若用户预期高频更新，需另评估刷新频率与成本，不在本架构内扩频。

## 15. 三个可推翻本方案的反例与替代

1. **反例：Mac 长期离线或不可用**。若本机无法保证 24/7 在线，rebang 三榜无法由本机 Ego 供给。替代：评估托管侧无头浏览器 runner 或第三方 rebang 数据源；在替代落地前，这三榜接受 degraded，不以缓存或参考站数据填充。
2. **反例：上游封禁 CF 出口 IP 或要求 key 留本地**。若云端主动 API 被 IP 限制拦截，或安全约束不允许上游 key 进入 Worker secret。替代：tophub 主动采集保留本机 launchd 出口，云端 cron 只做 fallback 编排；消费者仅处理本机可执行范围，不把 key 上云。
3. **反例：DO 配额/Alarm 可靠性不足**。若 DO 存储上限、Alarms 触发或单实例串行成为瓶颈。替代：退回 R2 条件写 create-once 租约登记表 + 外部定时扫描回收；或仅用 Queues pull 的短时可见性窗口，fencing 与幂等仍由应用侧实现；不把协调状态放 KV。

## 16. 直接证据与未验证

### 16.1 直接证据（仓库/本机实测）

- 34 榜构成（31 tophub + 3 rebang）、watchlist 31、rebang targets 3：`registry/boards.json`、`ops/watchlist.json`、`ops/ego/rebang-targets.json`。
- 现有 webhook/ingest 路由、认证、校验、R2 前缀、读侧仲裁：`worker/src/index.ts:383`、`:434-439`、`:457-564`、`:585-601`、`:603-671`、`:701-762`、`:844-891`、`:980-1007`。
- 既有采集契约、last-good 保留、0.7 闸门：`ops/lib/snapshot-contract.mjs:10-48`、`:73-76`；`ops/snapshot-watchlist.mjs`；`ops/rebang-fetch.mjs`。
- Ego 实测：默认 PATH 无 `ego-browser`；软链路径；`skill` 输出 v2.2.1 指南与 `end of guide` 标记；未启动 task space（§1.4）。
- 无主动告警通道、launchd 四个任务、凭证本地 0600 现状：审计 §4.1、§6.5、§3.3；`docs/08:173-175`、`:233`。

### 16.2 未验证（禁止当作结论）

1. CF 控制台是否存在仓库外 Cron Trigger；Worker `HOTLENS_*` / 新 `HOTLENS_POLL_SECRET` 是否在 CF 侧生效、以何种方式注入。
2. 上游 tophub 控制台当前订阅节点、回调 URL 注册状态、密钥有效性与余额。
3. 本机型/macOS 版本下，`StartCalendarInterval` 错过后唤醒是否补跑、补跑几次。
4. 2026-12-05 起 webhook 每日聚合归零的真实原因（上游停推/订阅变更/投递被拒）。
5. DO 在本项目负载下的配额、Alarm 触发可靠性与单实例串行余量。
6. 覆盖门中 3 个 rebang 目标的 Ego 可执行性（须 dry-run 实测）；31 tophub 云端主动调用在 CF 出口的可达性。
7. 长期主动采集成本均值；须以上游账单与 `/wh/stats` 对账为准。
8. 托管侧无头浏览器、第三方 rebang 数据源的可用性与合规性（反例替代项，未调研）。
