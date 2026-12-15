# HotLens 采集覆盖门报告（草稿，Task 1）

- 日期：2026-12-09（本地时间 CST，UTC+8）
- 状态：草稿；路径实测可执行性由 Task 9 dry-run 回填，本报告首版不代表上线验收结论。
- 范围：仅核对现有配置是否存在；未部署、未推送、未运行真实 Ego 采集。

## 1. 输入事实（来自仓库真实配置文件）

- 注册表 `registry/boards.json`：34 榜
- 云端 API 候选 `ops/watchlist.json`：31 条
- Ego 候选 `ops/ego/rebang-targets.json`：3 条

## 2. 桶计数

| 桶 | 含义 | 数量 |
| --- | --- | --- |
| MET | 路径已实测可执行（首版恒为空，Task 9 回填） | 0 |
| NOT MET | 配置存在，但运行时实测未通过 | 34 |
| BLOCKED | 双路径均无配置，没有任何可执行路径 | 0 |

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
| L4MdA5ldxD | 小红书 | absent | eligible | yes | Ego path configured; local executability verification pending (Task 9) |
| ARe1QZ2e7n | 拼多多 | absent | eligible | yes | Ego path configured; local executability verification pending (Task 9) |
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
| WxPub00001 | 微信公众号 | absent | eligible | yes | Ego path configured; local executability verification pending (Task 9) |

## 4. 未验证声明（不得作为已实测结论引用）

- Cloudflare 云端出口可达性：未验证。本任务未从 Worker / 云端环境实测上游 API 的网络可达性、DNS 与超时行为。
- 内部采集凭证（TOPHUB_KEY 等）在 Cloudflare 侧是否生效：未验证；本脚本与报告均不读取、不记录任何凭证值。
- Ego 本机可执行性：未验证。本任务未运行真实 Ego dry-run；目标条目在 targets 中存在不等于本机可执行。
- 本报告不声称 34/34 全量兜底；未配置路径不补手写上游地址，不猜测采集端点。配置存在的榜在实测通过前一律记为 NOT MET。

## 5. 回填说明（Task 9）

- 云端路径 dry-run 通过后，对应榜方可由 NOT MET 移入 MET；Ego 路径本机 dry-run 通过后同理。
- 双路径仍 absent 的榜保持 BLOCKED；Ego 离线、失败或页面改版时，对应 rebang 榜进入 pending/degraded，不伪造成功。
