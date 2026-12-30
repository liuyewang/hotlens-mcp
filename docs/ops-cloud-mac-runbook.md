# 云端与 Mac 运维手册

> 本手册进 git，只记录变量名、落点与处置口径；**不写任何 secret 真值**，也不读取或回显本机 `cf.env`、`~/.zprofile` 中的值。

## 1. 范围

先看[当前进度](08-项目总览与运维手册.md)。本文用于定位采集故障、核查凭证和判断能否切换。第 8–10 节列出本机任务、存储和公开数据排障方法。

## 2. 凭证矩阵

| 变量名 | 用途 | 落点 | 是否入库 |
|---|---|---|---|
| `TOPHUB_KEY` | 云端 Worker 调 tophubdata 上游聚合接口的 key | Worker 侧 secret；双跑时旧 watchlist 仍用本机 `~/.hotlens/cf.env` | 否 |
| `HOTLENS_POLL_SECRET` | Mac → Worker：`GET /internal/tasks`、`GET /internal/tasks/:job_id`、`POST /internal/claims` 认证 | 本机 `~/.hotlens/cf.env`（0600）；Worker 侧同名 secret | 否 |
| `HOTLENS_INGEST_SECRET` | Mac → Worker 结果写：`POST /internal/acks` 认证；与 POLL 角色独立、互不复用 | 本机 `~/.hotlens/cf.env`（0600）；Worker 侧同名 secret | 否 |
| `HOTLENS_INGEST_URL` | 消费者访问 Worker 的 base URL（非密钥） | 本机 `~/.hotlens/cf.env` | 否 |
| `CF_TOKEN` | 人工更正、原采集脚本及授权部署 | 本机 `~/.hotlens/cf.env`（0600） | 否 |
| `CLOUDFLARE_ACCOUNT_ID` | 与本机 `CF_TOKEN` 成对指定发布账号 | 本机 `~/.hotlens/cf.env`（0600），不在项目 `.env` 重复保留 | 否 |
| `CLOUDFLARE_API_TOKEN` | Cloudflare 部署与 API 调用 token；本机 `~/.zprofile` 注入，launchd 不读 `.zprofile`，脚本需显式 source | 本机环境，不进仓库 | 否 |
| `HOTLENS_WEBHOOK_SECRET` / `HOTLENS_WEBHOOK_URL_SECRET` | 上游 Webhook 校验；属退役阶段待移除项，当前链路尚未停用 | Worker 侧 secret | 否 |

## 3. 凭证轮换

1. 本机：更新 `~/.hotlens/cf.env` 中对应变量，保持文件 mode `600`；`set -a` source 后再启动消费者。
2. 仅限两端共用的密钥，按上表在 Cloudflare Worker secret 侧同步更新。`CF_TOKEN`、`CLOUDFLARE_ACCOUNT_ID` 和部署用的 `CLOUDFLARE_API_TOKEN` 不写入 Worker。
3. **只改一端会静默 401**：poll/claim/detail 不匹配 `HOTLENS_POLL_SECRET`，ack 不匹配 `HOTLENS_INGEST_SECRET`；失败不回显 secret，日志只记 hashid、条目数与失败类别。
4. 轮换后按下节健康检查确认链路恢复；不要在仓库、日志、R2 记录或产物文件中粘贴真值。

## 4. 健康检查口径

2026-12-15 起双跑。每天 08:00 和 20:00（UTC+8），云端按计划时间取得 `YYYY-MM-DD-0800` 或 `YYYY-MM-DD-2000` 时段。任务协调对象先登记时段，重复或更早时段不再执行。若登记后中断，不自动补扣费，需查当轮证据。Worker 上游请求仅来自定时入口。

- 每时段创建三个 rebang 任务。Mac 每 300 秒查询一次，逐个领取，租约 5 分钟，单次浏览器超时 240 秒。失联后只领取最新时段的有效任务，有效期最多 12 小时，默认最多尝试 5 次。回执先校验归属和租约，R2 发布成功后才登记成功。旧采集和新采集并行时使用条件写，按真实采集时间逐榜合并。
- 31 个 watch 榜独立采集，失败保留旧内容及采集时间，记为 failed，下一时段再采，不会交给没有目标网址的 Ego。外部错误码可能被归入 http，单凭分类不能断定余额或 IP 原因。
- 核实时段时查 `v2/snapshots/watch/cloud-<时段>.json` 的 counts 和每榜时间，再查 `GET /internal/tasks/<时段>:rebang:<hashid>` 的 status、attempts 与 result_ref。只用既有凭据和只读命令。旧采集会更新 current，不能靠 current 或 HTTP 200 推断具体时段全部通过。
- 双跑保留原有四个本机任务和 Webhook。安装消费者需核对 plist 中的绝对路径，复制 `ops/ego-consumer.plist` 到 `~/Library/LaunchAgents/ai.hotlens.ego-consumer.plist` 后通过 launchctl bootstrap 加载。`ops/install.sh` 只做文件同步，不负责加载。

- 存活：`GET /health/ready`（另有人工 `GET /health`）。
- 任务队列：`GET /internal/tasks?source=rebang&status=eligible`，返回可领取任务列表；单任务 `GET /internal/tasks/:job_id` 查状态。
- 消费者本机：
  - 标准输出 `~/.hotlens/consumer-out.log`，标准错误 `~/.hotlens/consumer-err.log`。
  - 退出码：`0` 正常一轮（含空 eligible）；`2` 凭证缺失，不发起请求；`1` 轮询、领取或回执异常。
  - 轮询 GET 在连接重置、套接字中断或超时时最多补试一次。认证拒绝、离线和 DNS 错误等待下个周期。领取与回执 POST 遇到中断先查询任务状态，不直接重复写入。
  - consumer-id 持久化在 `~/.hotlens/consumer-id`（0600）。

## 5. 常见失败分类对照

| 分类 | 触发情形 | 处置口径 |
|---|---|---|
| `network` | 本机/云端出口网络不可达、连接被拒 | Mac 轮询下个周期再试，云端 watch 失败等下个时段 |
| `http` | 上游返回 5xx / 4xx 非条目错误 | 同上；按上游状态码归类 |
| `timeout` | 单任务 Ego 240s 超时或上游请求超时 | 记 failed ack，其他任务继续。按下文复查迟到写入 |
| `schema` | 归一后条目缺失/非法、信封或归属校验不过 | 不落 good 榜；不补假数据 |
| `coverage` | 榜不在已配置可执行集合内 | 拒绝执行，不入本机抓取范围 |

上游错误码补充：

- `100300`：余额不足，外形近似空榜，必须显式识别为假失败，不得当成功空榜落盘。
- `100202`：上游 IP 限制；云端出口变为 CF 边缘 IP 时需在 CF 侧确认密钥生效与出口 IP 策略，必要时回退本机出口或谈白名单。

## 6. 回滚与退役边界

> 2026-12-17 第四轮未通过。原采集恢复没有改变这轮结果，以下切换步骤暂缓，详见[自然轮次记录](reports/hotlens-cloud-mac-verification-2026-12-09.md)。

**2026-12-29 用户拍板启用方案 A（节省 tophub 费用）**。依据上游 dashboard 实测：12-18 至 12-28 连续 11 天每天 93u/93 次（云端 08:00 全 31 + 云端 20:00 全 31 + Mac 晚间全 31 三跑叠加，约 ¥27.9/月），而 31 个 tophub 榜无空榜（空返回本就不扣费），Webhook 订阅与通知均为 0。切换后目标 **35u/天（约 ¥10.5/月）**：08:00 全 31 榜、20:00 仅微博/抖音/知乎/B站 4 榜，Mac 重复快照停用。历史注意：12-17 第四轮双跑验收曾未通过，故本次切换仍按第 2 步逐自然轮次验收，不视为历史验收自动合格。

1. Worker 配置 `worker/wrangler.toml` 的 `[vars]` 持久化 `HOTLENS_EVENING_SCOPE = "brief"` 并部署（直接改控制台变量会被后续 wrangler deploy 覆盖），08:00 仍采全部 31 个付费榜单，20:00 只采微博、抖音、知乎和哔哩哔哩。核验部署版本和配置后仅停用 Mac 的 `ai.hotlens.watchlist`：执行 `launchctl disable gui/$(id -u)/ai.hotlens.watchlist` 再 `launchctl bootout gui/$(id -u)/ai.hotlens.watchlist`（disable 持久到重启后仍生效），保留 plist。保留 rebang 每天四次、ego-consumer、归档与 Webhook 入口。
2. 按自然轮次核验晚间 4 个简报榜单的更新、其余 27 个付费榜单保留的时间和内容、3 个 rebang 任务及次晨全量恢复。检查失败榜降级与补采，不主动触发付费请求。首日（08:00 已按旧配置花 31u）若 20:00 前完成切换，当日总耗预期 35u。
3. 回滚：若晚间或次晨出现遗漏、过期或异常，在 `worker/wrangler.toml` 移除 `HOTLENS_EVENING_SCOPE` 重新部署（紧急回退生产旧版本 `fae3fe40-c0a6-49e7-b028-83f1233d1b4b` 亦可），再按原 plist 恢复 Mac 任务：`launchctl enable gui/$(id -u)/ai.hotlens.watchlist` 并 `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/ai.hotlens.watchlist.plist`，复核下一自然轮次。下文关闭全部调度的流程仅用于整体回滚。

**切换前按来源核对最长采集间隔（2026-12-16）**。按 [注册表](../registry/boards.json) 的 `fresh_after_minutes` 对照首尾跨午夜的相邻成功时间，含任务等待及发布延迟。当前三张 rebang 榜阈值 540 分钟。若只保留 08:00 和 20:00 两次云端派单，且无其他来源，准点成功仍会每天超时两段，每段约 3 小时。保留旧 Mac rebang 四次采集，计划最长间隔从 23:50 至次日 07:10 为 440 分钟。调整付费 watch 时单独验证免费榜。检查时核对各榜 `source_fetched_at`、`stale`、`degraded`，不能只看最新任务成功。

31 张 tophub 榜阈值 1560 分钟。若评估每日一次，准点采集只余 120 分钟延迟空间。若评估晚间部分采集，先离线验证未采榜保留原条目和时间，失败榜有降级标记，下一轮全量可恢复。上述为切换前验收条件，现有调度保持不变。


- 回滚只关闭调度：Worker 侧 `triggers.crons: []` 移除云端定时；本机 `launchctl bootout gui/$(id -u)/ai.hotlens.ego-consumer` 并移除对应 plist。DO 中未完成任务按保留期留存，不做数据迁移。
- **绝不恢复上游 Webhook**：不重新注册回调、不重新启用 webhook secret 分支；回滚后若上游仍残留旧订阅，可能继续投递，该残留风险官方文档无处置说明（未验证），退役前需在外部侧确认取消。
- 2026-12-16 复核上游订阅为 0，回调地址和接收入口仍保留，未经授权不重开；退役清单先行，五阶段顺序（双跑观察 → 覆盖门实测 → 外部取消订阅 → Worker 移除路由/处理器/secret → 保留内部写 API）见 `docs/reports/hotlens-webhook-decommission-checklist-2026-12-09.md`；清单状态按当前事实记录，不提前勾选完成。

## 7. 安全约束

- secret 仅存在于 0600 本地文件或 Cloudflare secret；仓库、日志、错误消息、R2 记录、消费者产物中不得出现 secret 值或 Authorization 头。
- 各密钥独立：不把上游 provider key 复用作内部接口 secret；`HOTLENS_POLL_SECRET` 与 `HOTLENS_INGEST_SECRET` 分角色使用。

### Ego Lite 默认标签异常（2026-12-17）

若旧采集和消费者出现 Not allowed 或 `ego-browser blocks CDP access to all extensions by default`，先分清是默认标签页报错，还是外部站点访问失败。参考 [Ego Lite 问题 948](https://github.com/citrolabs/ego-lite/issues/948)。`ops/lib/ego-page.mjs` 的 `initialPage()` 统一调用 `task.newPage()` 取得新空白页再访问目标站，不调用 `task.page("p1")` 或默认页 `page.url()`（后者会直接触发 CDP 扩展拦截）。安装时先同步此依赖，再同步 `ego/fetch-rebang.js` 和 `ego/consumer-fetch.js`。不改变权限、不自动重置已失败的任务。恢复后分别核对公开数据与下一轮任务结果。


## 8. 本机任务与英文归档

| Label | 时间 | 干什么 | 成本 |
| --- | --- | --- | --- |
| `ai.hotlens.ego-consumer` | 每 300 秒 | 逐个领取 rebang 任务并回写，无任务直接退出 | 不调付费上游 |
| `ai.hotlens.watchlist` | 北京 21:00 与 22:00（脚本判断纽约 09:00 才真跑）；方案 A 启用后已 disable + bootout，plist 保留 | 31 个 tophub 榜主动快照，写 R2（停用期间为 0） | 原 ¥0.31/次，停用后 ¥0 |
| `ai.hotlens.rebang` | 07:10 / 13:10 / 19:10 / 23:50 | 小红书、拼多多、微信公众号，写 R2 | ¥0 |
| `ai.hotlens.archive` | 09:10 | 已禁用，仅回退时用 `--from-api` | ¥0（模型费另计） |
| `ai.hotlens.webhookstats` | 23:50 | 云端首跑期间兜底，重建最近 7 个 UTC 日并追加本地 JSONL | ¥0 |

```bash
launchctl list | grep hotlens          # 看是否加载
launchctl print "gui/$(id -u)/ai.hotlens.ego-consumer"
tail -50 ~/.hotlens/watchlist-cron.log # 看跑得怎么样
```

云端用独立 Worker 的 Brief review 日志，以下只适用于旧本机记录。归档后用 `grep 'review zhihu' ~/.hotlens/archive.log | tail -5` 核对日期和排名。归档在沿用已有更正后、发布前提示。先看 `attribution`，逐条对照原题和摘要，确认英文标题与解释单独引用时仍区分指控和事实。再看 `question`，确认译文保留原题实际所问。两项可重叠。已有更正的条目跳过归属提示。日志只列匹配的期次，旧记录不代表本期异常。规则只做初筛，可能漏报或误报，不改译文、不阻止发布、不额外调用模型。

纽约 09:00 对应 UTC+8 夏令时 21:00、冬令时 22:00。两次本地触发，由脚本按纽约时间筛选，只执行一次。本机回退简报用 `--from-api` 读取已有快照，避免重复付费。

## 9. R2 存储与回调账本

```
云端 08:00 / 20:00 → 按 watchlist 主动请求 31 个 tophub 榜单 → R2 watch
                     → 分配 3 个 rebang 任务 → Mac 每 5 分钟查任务 → Ego → R2 rebang
云端 Browser Run    → 每榜每日四次错峰 → 独立快照 → 按采集时间合并至 R2 rebang
旧 Mac 定时任务     → 每日一次 watch、四次 rebang → 认证写入相同的 R2 来源
Webhook 接收入口   → R2 delivery + 单榜 current（入口保留，12 月 16 日查到订阅为 0）
```

响应里的 `source` 标明 `webhook` 或 `snapshot`；`source_fetched_at` / `generated_at` 来自数据本身，不能用上传时间伪造新鲜度。单榜和分类接口使用**同一套逐榜仲裁**，不再固定 webhook 优先。时间相同保留 webhook；某来源失败时另一来源仍可作为 last-good。

R2 关键路径：

- `v2/sources/{watch|rebang}/current.json`：主动采集 current。
- `v2/snapshots/{source}/{run_id}.json`：不可变采集快照，保留 90 天。
- `v2/webhook/boards/{hashid}/current.json`：webhook 单榜 current。
- `v2/webhook/deliveries/{delivery_id}.json`：不可变投递，保留 7 天。
- `v2/webhook/stats/{date}.json`：每日聚合账本，从投递记录离线重建。

Cache API 只剩可选加速，不是数据源；旧 KV 保留英文简报和迁移前历史账，不再承担 webhook 主写入。

**云端统计验收（2026-12-17）**。每天 UTC+8 23:00 由 API Worker 从 R2 重建当天及前六个 UTC 日，不派单、不调上游。当天数据尚不完整，次日再补。12 月 17 日部署版本 `11ba01a2-3d92-4c65-aa48-4aa2645a9536` 已读回 100%，存储就绪 31+3，旧统计可读。17 日首跑与本机七日统计一致。

12 月 18 日复盘先读 R2 `v2/webhook/runs/2026-12-17.json`。应有 15:00 UTC 的 scheduled_at、完成时间、七个日期的 totals 和空 failures。失败日期不得当成零。与 23:50 的本地 JSONL 和公开 `/wh/stats?date=YYYY-MM-DD` 核对，解释两次运行间新增投递。公开统计可能被兜底覆盖，不能单独证明云端成功。核对通过后才停 `ai.hotlens.webhookstats`，停止后本地 JSONL 和历史候选扫描也不再自动更新。

若统计异常，保留本机兜底，只从 API 触发器移除 UTC 15 时并读回，保留浏览器时段，保留简报调度。若需一并撤回统计和浏览器，先恢复 `0 0,12 * * *`，再回退到 `dcfeacde-c74a-4b6a-8daf-204e7dc6cafe`，复核采集时段和健康检查。

`ops/webhook-stats.mjs` 对 2026-12-03 起的日期调用认证重建接口，从不可变 R2 delivery 离线聚合；对更早日期只读取旧 KV。公开响应包含：

- `storage: r2-daily-aggregate`：来自 R2 每日聚合，`generated_at` 是重建时间。
- `storage: legacy-kv`：迁移前历史账，不再更新。
- `live: false`：两种都不是实时计数器。`cost_yuan` 是每条记录按 ¥0.01 换算的估计值。
- 日期按 UTC 计算。日期无效或未来日期返回 400。无保存记录返回 404，存储异常或聚合损坏返回 503，以上均以 null 表示未知数量及估算金额。已保存的空聚合仍返回 200 和 0。认证重建仅允许今天及前六日，已有榜的记录数减少或并发写入冲突时返回 409。

R2 delivery 只保留 7 天，所以漏跑补建窗口也是 7 天；更早历史读取已保存的 R2 聚合、本机 JSONL 或迁移前的旧 KV。新账本统计“已注册且成功存储”的投递，不等同上游财务发票；若未来订阅 registry 外节点，需另行核算。`watchlist-candidates.mjs` 仅保留为历史辅助，不能再依靠新账本发现未注册投递。

## 10. 公开数据排障

| 现象 | 先看什么 |
| --- | --- |
| 某榜 404 | 在 `registry/boards.json` 吗？`/v1/catalogue` 有它吗？ |
| 某榜 degraded / unavailable | 看对应 run 的 `error`、last-good 和 `source_fetched_at`；采集失败不应覆盖旧 items |
| 数据是旧的 | 同时比较 webhook 与 R2 current 的有效采集时间；较新者才应获胜，不要固定 purge webhook |
| 分类与单榜来源不一致 | 用同一 hashid 对比两个端点；分类也必须逐榜执行双源仲裁 |
| `/wh/stats` 不是实时变化 | 先看 `storage` 和 `generated_at`；R2 是每日聚合，legacy KV 已停更 |
| 改了代码没生效 | 核对 Worker Version 与部署日志，不要连续重复发布 |

### 消费者迟到写入

外层命令退出后 Ego 脚本可能继续运行。每次采集的 OUT 由父进程指定，写在独立临时目录内。子进程不得重建该目录。只有命令成功且 JSON 可解析才替换 consumer-latest.json，失败时保留上次文件。确认本次成功要看对应任务回执与归档。升级或回滚时在消费者空闲期间成对同步 ego-consumer.mjs 与 ego/consumer-fetch.js。

## 11. 脱离本机的迁移验收

2026-12-17 核对生产配置。目标是 Mac 关机后仍能自动更新榜单、归档、生成英文简报和核对异常。现阶段只完成部分迁移。网页与 API 能打开不能证明后台持续更新。

| 工作 | 当前证据 | 切换前要验证 |
|---|---|---|
| 官网、API、31 榜 | Pages 与 Worker 在线。生产定时 00:00、12:00 UTC，绑定 R2、KV、任务对象。Mac 旧采集并行 | 六轮验收已出现失败，保留回退。单独检查每榜新鲜度、历史归档和重复计费 |
| 另 3 榜 | Cloudflare Browser Run 各取到 20 条，已部署，Mac 仍在双跑 | 逐榜检查下方云端回执、归档与公开时间，未验证前不撤 Mac |
| 英文简报 | 12 月 17 日已将 09:10 发布切到独立 Worker。已关闭本机同名时段的归档任务，保留 plist | 18 日首跑已核对，继续查模型结果、发布时间及下游读取。四榜成功条数按各榜实际前 20 条核对 |
| 历史和统计 | 线上已有 R2 快照和定时统计，本机保留既有英文历史、统计兜底和人工排障脚本 | 对照历史保留、恢复及统计口径，迁移必需的定时工作。个人 MCP 客户端、开发工具和人工编辑无需常驻服务器 |

### 云端浏览器三榜验收

12 月 17 日 16:27（UTC+8）确认 API 版本 `f2cac6c1-8bea-4db6-b741-ac355def4dc3` 100%，BROWSER 绑定与时段已读回。健康和三榜均 200，当时公开的仍是 14:47 的 Mac 结果。普通 HTTP 仅得 10、10、0 条。Cloudflare Quick Actions 独立实测三榜共 60 条，均有唯一原题及对应域名链接。首次公众号空表和快速连请求的 429 已通过等待第 20 条目标链接、分时采集处理。远程开发代理曾报 WebSocket 失败，实测通过 Cloudflare API 进行，定时 Worker 首轮窗口 9/12，见[验收报告](reports/hotlens-cloud-mac-verification-2026-12-09.md)。

| 榜单 | UTC+8 每日时刻 | 首次自然触发 | 成功样本浏览器秒数 |
|---|---|---|---|
| 公众号 | 00、05、11、17 | 17 日 17:00 | 6.27 |
| 拼多多 | 03、09、15、21 | 17 日 21:00 | 6.16 |
| 小红书 | 04、10、16、22 | 17 日 22:00 | 7.06 |

- [调度与解析](../worker/src/browser-boards.ts)复用 Ego 的公开目标清单，不复制本机登录态。按[官方限额](https://developers.cloudflare.com/browser-run/limits/)和[价格](https://developers.cloudflare.com/browser-run/pricing/)，免费账户每日共享 600 秒。按成功样本估算每日约 78 秒，实际看回执和账户用量。无自动重试，不升级套餐。小红书只保留可验证的可见计数，不从月日推算发布时间或视频时长。
- 按约定窗口复核前 24 小时，按上表换算 UTC。运行名为 `browser-YYYY-MM-DDTHH-wechat`（另两榜后缀为 `pdd`、`xiaohongshu`）。查 `v2/browser/<运行名>/attempt.json`、同目录 `completed.json` 和 `v2/snapshots/rebang/<运行名>.json`。18 日 17:09 后还要检查同目录 `failed.json` 的 stage、reason、HTTP 状态和解析数量。发布或回执阶段异常需先核对归档和 current，禁止盲目重跑。只有尝试记录时查 Worker 报错，缺回执不能判为成功。核对各 20 条、名次、域名、标题、真实采集时间、公开结果及相邻成功间隔不超过 9 小时，较新的 Mac 更新可能覆盖公开结果。不同时间的榜单不要求完全相同。不可将独立浏览器结果计入原六轮 Mac 派单验收。
- 保留 Mac 对照至完整周期通过。通过后按下方步骤切换。若需退回 Mac，先将 API 触发器还原为 `0 0,12,15 * * *` 并读回，需要时回退到 `11ba01a2-3d92-4c65-aa48-4aa2645a9536`。保留简报、统计和旧采集。

切换前在不重复收费的前提下隔离验证，逐项撤掉依赖。失败时保持原发布者和最近成功的真实时间，禁止因旧榜仍可读而判定迁移成功。最终验收须有不依靠本机执行的完整更新周期、逐榜记录、英文简报及失败恢复证据。

20 日 20:10 复核 11/12，拼多多 15 点解析失败，早间观察被完整窗口取代。保留 Mac、旧采集和 Webhook。私有回执见 `~/.hotlens/reports/audit/` 的 `night-1220` 和 `review-1219`。20 日 20:20 版本起，拼多多要求 20 个不同商品编号，校验固定主机和落地路径，每条仅一个正整数 goods_id。同名不同编号允许，同编号换跟踪参数拒绝。编号缺失或重复先查来源格式，禁止放宽为只看链接。其他榜继续检查不同标题和链接。

20 日 21:00:54 拼多多恢复，距 09:00:51 约 12 小时，旧窗口仍为 11/12。20 日 21:10 至 21 日 21:10 以恢复记录为拼多多前界，browser-window.ts 核对 night-1221 与 night-1220 通过。三榜各 4/4，12 组尝试、完成及独立快照匹配，失败回执均为 404。拼多多、小红书最长约 6 小时，公众号约 7 小时，均低于 9 小时。最新三榜公开时间、排名、标题、链接共 60 条与快照一致。API 和支付 Worker 错误计数均为零，API 另见客户端断开。保留双跑，不推断 Mac 已可关机。

### 离线核对云端时段

用 [browser-window.ts](../ops/browser-window.ts) 核对已保存的 R2 证据。无需联网、凭证或重跑。按第 11 节把每个时段的三个回执分别存成 `<运行名>attempt`、`<运行名>completed`、`<运行名>failed`，快照存成 `<运行名>.json`。每个目录保留 `errors`，每行是本地文件名、空格和读取状态。如 `browser-2026-12-19T13-pddfailed 404`。只有明确的 404 才能证明没有失败回执。传入本期和前期目录，覆盖窗口开始前 24 小时内每榜最近一次成功记录。

```bash
node --import tsx ops/browser-window.ts 2026-12-19T20:10+08:00 2026-12-20T20:10+08:00 "$CURRENT_DIR" "$PREVIOUS_DIR"
```

按开始时间含、结束时间不含统计。半天观察也可用，但只有完整 24 小时、每榜四次、跨边界最大间隔均不超过 9 小时才返回退出码 0。间隔为 null 表示缺少基准。通过后仍须另查公开版和云端错误指标。若仅跨窗口旧故障影响连续性，保留原结论，另以恢复后的完整周期再评估。

### 英文简报独立运行

- Cloudflare 免费账户返回 10072，原五个触发器已满。HotLens API 使用[一条合并规则](../worker/wrangler.toml)，浏览器时段见上表，UTC+8 的 08:00 和 20:00 采集，23:00 只做统计。独立 `hotlens-daily-brief` 为 `10 1 * * *`，不提供 HTTP 入口。两边都已从线上读回。模型仅用已授权的项目密钥，不接收读者凭据。
- 检查 `v2/snapshots/watch/cloud-YYYY-MM-DD-0800.json` 四榜的实际采集时间。检查 `v2/briefs/YYYY-MM-DD/attempt.json`、同目录 `candidate.json`、KV `brief:YYYY-MM-DD` 及公开日期版、最新简报和 RSS。候选为生成时的原稿，后续人工更正以 KV 为准。历史本机副本不再自动刷新。
- 每天最多四次模型请求，已有当日版时跳过。R2 条件写保留当天尝试记录，失败不自动再扣费。不得删除标记、盲目重跑或覆盖人工更正。
- **定位缺期（以下新增文件需新版发布后才有）**。在 `v2/briefs/YYYY-MM-DD/` 下查 `attempt.json`。取得锁之前的首个失败见 `preflight-failed.json`，之后见 `failed.json`。回执仅含 `run`、`finished_at`、`stage`、`platform`（整期为 null）与 `category`。先查输入与锁，再看翻译（模型错误、JSON、结构、无可用行）、完整性、逐榜保存、审阅、候选写入和 KV 复查与发布。回执写入异常时查同一时段脱敏日志。只有尝试记录不能判定超时、具体平台或实际扣费次数。
- **逐榜恢复**。通过校验的译文按平台只写一次到 `boards/<platform>.json`。备份写入抛错时查日志和 `warnings/<platform>.json`，其余榜继续，已有同名文件冲突则停发。备份不自动续跑或对外提供。优先检查 KV 及 `candidate.json`，人工恢复前逐榜对照当日 08:00 快照的前 20 条或实际较短长度（例如 20/19/20/20），核验日期、平台、采集时间、名次、标题、链接与非空英文标题和说明。齐全且确认 KV 无当日版后，按授权恢复并回读日期接口。缺行、重复行号、空译文或缺榜均不得拼凑发布，缺口另行处理。
- 回退时先取消独立 Worker 的触发器并核实无在途任务、无当日重复收费风险。再用 `launchctl enable gui/$(id -u)/ai.hotlens.archive` 和 `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/ai.hotlens.archive.plist` 恢复下一轮。不得同时运行两个发布者。切勿为了回退简报而关闭 API 的采集规则。


### 三榜停止 Mac 派单与恢复

1. 先确认连续 24 小时验收通过、公开结果正常、无未解释的云端错误。12 月 20 日 08:42 生产已绑定 BROWSER，三榜每天各四次。停派单开关仅完成代码测试，默认仍双跑。
2. 在两个派单时段之间，于 worker/wrangler.toml 的 [vars] 设置 `HOTLENS_REBANG_MODE = "cloud"` 并按发布流程部署 API。核对线上版本、变量、BROWSER 和原定时表。此开关只停止 08/20 点的 rebang 派单，不改变 watch 或浏览器时段。变量缺失、拼写错误或无浏览器绑定时仍派单。
3. 等待已有 rebang 任务完成，确认无在途采集、下一派单时段没有新 rebang 任务。仅停用本机 `ai.hotlens.ego-consumer` 和 `ai.hotlens.rebang`，保留可恢复的 plist 并确认重启不会自动重载。继续核验三榜完整周期和公开时间。不要停用其他任务或 Webhook。
4. 如需恢复，先重新启用并加载两个本机任务，确认均已就绪，再移除变量并发布，读回配置并在下个自然时段验证派单和完成回执。停用后的本机任务不会因变量回退自动加载。不要手动重放付费调度。
