# HotLens 采集覆盖门报告（Task 9 回填）

- 日期：2026-12-09 首版草稿；2026-12-15 Task 9 本机 dry-run 实测回填。
- 状态：本机 Ego dry-run 证据见 §6；云端 Cron 闭环未实测，本报告不代表上线验收结论。
- 范围：仅核对现有配置是否存在；本轮未部署、未推送、未运行云端真实采集。

> 2026-12-15 后续更新：生产修复已部署，Mac 已加载。下表为 Task 9 时点，生产逐榜结论须等自然调度。[最新证据](hotlens-cloud-mac-verification-2026-12-09.md)见第 7 节。

## 1. 输入事实（来自仓库真实配置文件）

- 注册表 `registry/boards.json`：34 榜
- 云端 API 候选 `ops/watchlist.json`：31 条
- Ego 候选 `ops/ego/rebang-targets.json`：3 条

## 2. 桶计数（2026-12-15 回填）

| 桶 | 含义 | 数量 |
| --- | --- | --- |
| MET | 路径已实测可执行（仅本机 Ego dry-run 合格） | 3 |
| NOT MET | 配置存在，但运行时实测未通过 | 31 |
| BLOCKED | 双路径均无配置，没有任何可执行路径 | 0 |

口径：3 条 Ego 榜在本机真实 dry-run 解析合格，记「本机 dry MET」；这不等于云端闭环 MET。31 条云端 API 候选尚未经真实 Cron/workerd/R2 链路验证，保持 NOT MET。配置存在 ≠ 实测通过。

## 3. 逐榜明细

| hashid | 名称 | cloud_api | ego | executable | reason |
| --- | --- | --- | --- | --- | --- |
| KqndgxeLl9 | 微博 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| Jb0vmloB1G | 百度 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| mproPpoq6O | 知乎 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| Q1Vd5Ko85R | 36氪 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| KMZd7VOvrO | 知乎日报 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| DpQvNABoNE | 抖音 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| Y2KeDGQdNP | 少数派 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| mDOvnyBoEB | 豆瓣电影 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| 5VaobgvAj1 | 虎嗅网 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| Om4ejxvxEN | 百度贴吧 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| 4KvxEX0dkx | 微信读书 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| yjvQDpjobg | 淘宝 ‧ 天猫 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| 7Gdab3peQy | 淘宝 ‧ 天猫 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| L4MdA5ldxD | 小红书 | absent | eligible | yes | MET（本机 dry）：2026-12-15 dry-run 解析 10 条，schema 2.0，时间戳可解析；云端闭环未验证 |
| ARe1QZ2e7n | 拼多多 | absent | eligible | yes | MET（本机 dry）：2026-12-15 dry-run 解析 10 条，schema 2.0，时间戳可解析；云端闭环未验证 |
| x9ozqX7eXb | 今日热卖 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| 0MdKam4ow1 | 第一财经 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| X12owXzvNV | 雪球 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| YKd6JOqdaP | 国家统计局 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| rYqoXQ8vOD | GitHub | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| rx9ozj7oXb | 新浪财经新闻 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| n3moBVoN5O | CSDN | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| Ywv4J0xePa | 国家统计局 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| QaqeEaVe9R | 掘金 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| 3adqZlMeng | 中华人民共和国外交部 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| VaobJ88oAj | 站酷 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| 3QeLX0Ge7k | 创业邦 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| qndgNRZvLl | 36氪 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| YqoXVNzdOD | 每日经济新闻 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| x9oz0gndXb | 南方都市报 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| wkvlPjqvz1 | 中国教育报 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| Vaob1JqeAj | 东方财富网 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| 74KvxwokxM | 哔哩哔哩 | eligible | absent | yes | cloud API path configured; runtime reachability and credential verification pending (Task 9) |
| WxPub00001 | 微信公众号 | absent | eligible | yes | MET（本机 dry）：2026-12-15 dry-run 解析 20 条，schema 2.0，时间戳可解析；云端闭环未验证 |

## 4. 未验证声明（不得作为已实测结论引用）

- Cloudflare 云端 Cron 调度、workerd 运行时、R2 落盘与读取闭环：未验证；本轮未从 Worker / 云端环境实测。
- 内部采集凭证（`TOPHUB_KEY`、`HOTLENS_POLL_SECRET`、`HOTLENS_INGEST_SECRET` 等）在 Cloudflare 侧是否生效：未验证；脚本与报告均不读取、不记录任何凭证值。
- 31 条云端 API 候选的真实上游可达性、DNS、超时与 `100202` IP 限制：未验证。
- 本报告不声称 34/34 全量兜底；未配置路径不补手写上游地址，不猜测采集端点。配置存在的榜在实测通过前一律记为 NOT MET。

## 5. 回填口径

- 云端路径经真实 Cron/workerd/R2 闭环验证通过后，对应榜方可由 NOT MET 移入 MET；Ego 路径本机 dry-run 合格仅记「本机 dry MET」。
- 双路径仍 absent 的榜保持 BLOCKED；Ego 离线、失败或页面改版时，对应 rebang 榜进入 pending/degraded，不伪造成功。

## 6. Task 9 本机 dry-run 证据（2026-12-15）

- 环境：默认 PATH 下 `which ego-browser` 退出 1；追加 `~/.local/bin` 后 `ego-browser --version` = `ego-browser 0.6.4.33`（chromium 158.0.8127.89，node v26.13.0）；`ego-browser skill` 结尾标记 `[ego-browser:skill] end of guide v2.2.1`，计数 1。
- 命令：`node ops/ego-consumer.mjs --once --dry`；退出码 0；未 poll/claim/ack，未写 R2。
- 产物：`~/.hotlens/consumer/consumer-latest.json`，`schema_version 2.0`、`category rebang`，`counts {attempted:3, succeeded:3, served:3, degraded:0}`。
- 逐榜：小红书 `L4MdA5ldxD` 10 条；拼多多 `ARe1QZ2e7n` 10 条；微信公众号 `WxPub00001` 20 条；每板 `source_fetched_at` / `last_success_at` 均可解析。
- 残留检查：`listTaskSpaces()` 干跑前后对比，未新增 agent 空间；既有用户空间 `id 0` 与既有 agent 空间 `id 273` 未被改动。
- 完整验证清单与未验证项见 `docs/reports/hotlens-cloud-mac-verification-2026-12-09.md`。
