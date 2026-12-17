# Cloud ↔ Mac 链路验证报告（2026-12-09 设计 / 2026-12-15 Task 9 与 P0 上线复核）

> 最新进度见第 7 节。第 1–6 节保留先前本机试跑时的结论。

- 基线提交：`e1bdc44`；本轮只做本机真实 Ego dry-run 与证据回填，未部署、未装 launchd、未取消外部订阅。
- 口径：本机 dry-run 合格 ≠ 云端闭环合格；配置 eligible ≠ 实测 MET。未验证项逐条列出，不写成通过。

## 1. 环境实测（真实命令与输出摘要）

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 默认 PATH 解析 | `which ego-browser; echo exit=$?` | 退出 1（默认 PATH 不含 `~/.local/bin`） |
| 版本 | `PATH="$HOME/.local/bin:$PATH" ego-browser --version` | `ego-browser 0.6.4.33`；chromium `158.0.8127.89`；node `v26.13.0` |
| 指南完整性 | `ego-browser skill \| grep -c "end of guide"` | 计数 1；结尾行 `[ego-browser:skill] end of guide v2.2.1` |
| 全局 API 存在 | `ego-browser nodejs -e 'console.log(typeof taskSpace, typeof listTaskSpaces)'` | 均为 `function` |

说明：消费者 shell 已把 `$HOME/.local/bin` 前置到 PATH；默认 shell 若不加该路径，`ego-browser` 不可用。

## 2. 消费者 dry-run（真实 Ego，非 mock）

命令：`node ops/ego-consumer.mjs --once --dry`；退出码 0。

- 纯本机路径：不 poll、不 claim、不 ack、不写 R2；缺云凭证不阻断 dry。
- 产物：`~/.hotlens/consumer/consumer-latest.json`，`schema_version "2.0"`、`category "rebang"`，`counts {attempted:3, succeeded:3, served:3, degraded:0}`。

| hashid | 名称 | 条目数 | 首条标题（截断） | 时间戳 |
| --- | --- | --- | --- | --- |
| `L4MdA5ldxD` | 小红书 | 10 | #小红书影视灵魂二创节[话题]# #我的观影报告 | `source_fetched_at` / `last_success_at` 均可解析 |
| `ARe1QZ2e7n` | 拼多多 | 10 | 【都市丽人】山茶花香氛美肤衣… | 同上，可解析 |
| `WxPub00001` | 微信公众号 | 20 | MUST 提名图鉴｜移动操作系统 & 国产Agent | 同上，可解析 |

条目 `title` 为字符串、`url` 为 http/https；未补任何假数据。

## 3. TaskSpace 收尾与残留检查

- 官方列表手段：`listTaskSpaces()`（指南「Spaces, rounds, and pages」章节）。
- dry-run 前基线：既有用户空间 `id 0`（ownership `user`）、既有 agent 空间 `id 273`（「三款上线配套稿」）。
- dry-run 后再次 `listTaskSpaces()`：仍仅 `0` 与 `273`，未新增 agent 空间；既有两个空间未被改动。
- 受控失败探针（临时脚本，未改生产 targets）：`waitForSelector` 超时抛错被 inner `catch` 记录，`finally` 中 `await task.finish({ keep: [] })` 执行；探针退出码 0，事后空间列表无新增残留。

### inner failure 与 outer timeout 区分

- **inner failure（页面内选择器/抓取异常）**：已用真实 Ego 探针验证，错误被单任务 `catch` 捕获并记入板级 `error`，不中断同空间其他目标；finally 收尾可达。
- **outer timeout（240s 外层 kill）**：`execFileSync` 超时杀子进程后，远端 `task.finish` 是否一定执行，本轮无直接证据；**标未验证**，不为伪绿而等待或伪造。需后续在真实长任务超时场景下观察远端空间是否残留。

## 4. 覆盖门结论（回填见 `hotlens-coverage-gate-2026-12-09.md`）

- MET（本机 dry）：3 条 Ego 候选——小红书、拼多多、微信公众号。
- NOT MET：31 条云端 API 候选，未经真实 Cron/workerd/R2 闭环验证。
- BLOCKED：0 条；注册表 34 条均至少有一条已配置路径。
- 再次声明：本机 dry MET 不代表云端闭环 MET；不得据此声称 34/34 兜底。

## 5. 未验证项（不得作为已实测结论引用）

- 云端 Cron 调度是否按 `0 0 * * *` / `0 12 * * *` 触发、错过是否补跑：未验证。
- workerd 事务/告警与 R2 一致性、DO Alarm 回收在真实运行时的行为：未验证（本轮仅本地 stub/内存测试）。
- 内部凭证（`TOPHUB_KEY`、`HOTLENS_POLL_SECRET`、`HOTLENS_INGEST_SECRET`）在 Cloudflare 侧是否生效：未验证；本报告不读取、不记录任何真值。
- 离线恢复后积压任务经 claim/lease/fencing 的衔接：未真机验证。
- launchd 真实拉起消费者、日志落盘与退出码透传：未在本轮真机加载（只交付安装件）。
- 外部上游订阅/回调注册状态、Webhook 密钥有效性：未验证，退役须人工在外部控制台确认。
- 托管无头浏览器在生产机的稳定性、长期内存/性能：未验证。
- 云端出口 IP 限制（上游 `100202`）与余额不足假失败（`100300`）在真实链路的表现：未验证。
- 唤醒补跑、主动告警通道、长期采集成本：未验证；现状无主动告警。

## 6. 回归基线

- Task 9 未改业务代码。Task 10 本地回归结果见下节。
- 本轮真实 Ego 调用未暴露生产脚本 bug；未做 TDD 修复提交。

## 7. 2026-12-15 P0 接续（基线 19b7260）

本轮验收按调度 → 内部任务 → Mac 领取 → 快照回写 → 公开读回推进。先在本地 workerd 隔离上游与浏览器，检查任务路由、失败恢复、新旧快照及重复回执，再做全量回归和生产前只读核对。生产部署、付费双跑和退役分别记录，不以本地结果代替。

### 本地验收

- 2026-12-15，`npm run check:p0` 的 295 个测试、构建、Worker 类型和 registry 同步检查通过。`test/cloud-mac-runtime.test.mjs` 在 workerd 2026-11-29 上运行 SQLite Durable Object 与本地 R2，拦截全部上游请求。生产兼容日期仍为 2026-12-02。已锁定现有 Wrangler 依赖树里的 Miniflare 与 esbuild 为直接开发依赖。
- 原实现对认证任务查询返回 503，改为访问同名协调对象后返回 200。调度使用计划时间。模拟同时送达同一时段两次，修复前发出 62 次请求，修复后 31 次。失败账本异常不再阻断成功榜的发布。
- 原实现三榜先批量领取再串行采集，模拟每榜 200 秒时仅一榜能在租约内完成。改逐个领取后全部按时完成。已覆盖空榜、错榜、迟到、重复、条件写冲突、存储读写失败、过期任务和重试上限。
- 16:43（UTC+8）使用本地 workerd 与真实 Ego 执行三次单榜领取、采集、回写、读回。小红书 10 条、拼多多 10 条、公众号 20 条。其余 31 榜模拟。测试前后没有残留本次任务空间。未调用付费上游或模型。
- 临时 launchd 调用与简报相同的 Node 对 `dist/archive/cli.js` 做 `--check`，退出 0，临时任务已移除。已修正安装脚本遗漏 `--from-api` 的问题。正式简报任务的上次退出原因为 `OS_REASON_CODESIGNING`，当前签名校验通过，未重新运行或重装正式任务。下一期须核对实际产出。

### 生产回执（2026-12-15，UTC+8）

- 修复前只读核实 Worker 已有两条 Cron、R2、KV、任务对象和所需凭据绑定。认证任务 GET 返回 `503 UNEXPECTED_WORKER_ERROR`。旧版本 `be7c71ad-9372-4c49-b0e7-e8203efee937`。
- 16:46 完成 Wrangler 4.170.0 预演及正式部署，Cloudflare 读回 `3da5218a-5676-4481-a643-3d85b3912f00` 承载 100% 流量，域名和两条 Cron 不变。认证任务列表返回 200 且为空，缺凭据或错用写凭据返回 401。两个认证快照 GET 都返回 200。
- 16:47 加载 `ai.hotlens.ego-consumer`，周期 300 秒。首次 launchd 空轮询和 16:52 自动触发的第二次空轮询均退出 0，错误日志为空。仅安装新增消费者文件和 plist，复用经逐文件比对一致的三个依赖，未更改旧四个任务或 Webhook。
- 16:48 正式站首页、/boards、API 的 /brief、/v1/categories、/health/ready 均返回 200。逐榜查询 /v1/boards/:hashid，34 榜都有条目和数据时间，均来自 snapshot，无 stale/degraded。watch 生成时间 12 月 14 日 22:00，rebang 为 12 月 15 日 13:10。以上均为旧快照。`npm run test:e2e` 免费层及 MCP 冒烟均通过。另一次直接 Node 探测超时，独立 curl 读回通过。Wrangler 直接只读 R2 watch current 确认 31 榜。使用现有代理执行 `NODE_USE_ENV_PROXY=1 npm run selfcheck` 最终 8 项全过。
- 英文简报基线为 12 月 14 日、4 榜 80 条。各榜前五项合计 169 条，其中 4 条 URL 与含英文标题及说明的简报条目完全相同。这里只比较 URL，不能推断前端英文展示率、用户数或留存。

### 72 小时验收待办

观察窗口为 2026-12-15 16:48 至 12-18 16:48（UTC+8）。六个计划时段为 15 日晚、16 和 17 日早晚、18 日早。到期按[运行手册](../ops-cloud-mac-runbook.md)复查每次云端历史快照、三榜回执与公开时间，记录真实覆盖、旧数据保留、异常、费用和简报日期。避免把旧 Mac 更新的 current 当成云端证据。

- 前三轮已验证 31 榜生产 API、云端定时和 Mac 带任务回写。第四轮见下，仍需最后两轮、完整时长、睡眠恢复及外层超时清理证据，结束时复核账单。未配置任何自动切换或退役操作。
- 任一轮数据缺失先查任务和快照，不补跑付费请求。若需回退，按[回滚边界](../ops-cloud-mac-runbook.md)停新调度与消费者，保留旧数据和历史记录。不得擅自重新注册外部回调。

### 2026-12-16 20:00（UTC+8）第三轮

- 生产 Worker 版本 `dcfeacde-c74a-4b6a-8daf-204e7dc6cafe`，UTC 0 时、12 时调度生效。R2 `cloud-2026-12-16-2000` 归档 31/31 成功，1,026 条，0 降级。拼多多、小红书、微信公众号分别于 20:03:13、20:03:39、20:03:47 完成，均一次成功，各 20 条，原题、URL、名次各自无重复。独立归档与 19:10 的旧 Mac 三榜采集分开核验。
- 20:04 验证 34 份公开榜单时间和哈希，20:05 完成所有条目比对。34 榜 1,086 条全部匹配，无更新覆盖、过期或降级。上游账户消耗增量与 31 次请求一致，未补跑。费用记录留本机。
- npm 0.11.0 在隔离目录预置当日早间简报，换榜前四榜 79 条英文、4 条更正逐项相符。换榜后 79 条均无早间译文，包含两条原题、URL、排名均相同的哔哩哔哩记录。英文版仍是早间采集，对晚间榜单不作英文覆盖承诺。

### 2026-12-17 08:00（UTC+8）第四轮

- R2 cloud-2026-12-17-0800 归档 31 榜 1,027 条与公开榜逐条相同。Mac 三项各尝试 5 次后失败，无结果归档。原采集也受影响。三榜在公开接口保留昨晚 20:03 的各 20 条和原始时间，标为 stale。
- Ego Lite 0.6.5.30 新任务默认标签在导航前调用 url() 即报 Not allowed。只在确认唯一标签为代理新建的 chrome://newtab/ 且出现该错误时用本任务的空白页。外部网址访问错误不触发换页。另观察到 10 张卡片可有 20 个主链接。两条路径共用实际卡片计数，最多额外等待 6 秒补齐 20 条，仍允许达到下限的短榜。
- 501 项测试通过。两条路径实测各 20、20、20 条，已同步本机运行文件。08:49 原采集单独恢复三榜，回读 34 榜 1,087 条与相应采集结果、时间、哈希一致，全部 fresh。08:00 仍计失败，不补跑付费请求。未改变调度。下一轮 20:00 复查新任务回执和归档，暂不撤旧链路。
