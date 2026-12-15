# Cloud ↔ Mac 链路验证报告（2026-12-09 设计 / 2026-12-15 Task 9 回填）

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

- 本轮未改业务代码；测试与类型检查基线留待 Task 10 全量回归（`npm test`、`npm run build`、`npm run typecheck:worker`、`npm run check:registry`）回填。
- 本轮真实 Ego 调用未暴露生产脚本 bug；未做 TDD 修复提交。
