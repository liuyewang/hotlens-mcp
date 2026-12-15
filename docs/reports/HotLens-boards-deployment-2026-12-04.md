# HotLens 独立榜单 — 运行时采集同步、发布与 Pages 部署证据（Task 11）

- 计划批次：2026-12-04 独立榜单（Task 1–10）
- 实际执行时间：2026-12-15（本地 CST，UTC+8）；线上部署记录时间 2026-12-15T01:58:24.866873Z
- 基线：Task 10 独立评审结论 **APPROVED（静态 / 非视觉）**，修复轮聚焦 28/28、全量 197/197（Task 10 记录）
- 范围：仅运行时 `$HOME/.hotlens` 同步、一份真实快照发布、`main` 推送与 Pages 部署、非视觉线上校验、回滚归档准备。
- 边界遵守：未读取、修改、暂存或提交 `海外用户体验报告-2026-12-03.md`；未执行 `wrangler deploy`、`npm publish`、新建 tag、Registry 发布、停用 Webhook 或新采集架构；未删除 R2/KV 快照，未远程清除浏览器 localStorage。

## 1. 提交基线（Step 1，写入/部署前留存）

| 项 | 完整 SHA |
| --- | --- |
| pre-boards 回滚提交（`e17d0e6`，设计稿，无 `/boards` 实现） | `e17d0e61ccf05b74923694338e03ee69b7955037` |
| release 评审提交（`eb72583`） | `eb725832e6e64b7b67c5a1f782e55b3901d5ca0c` |

- 工作区状态：无暂存改动；唯一未跟踪项为受保护报告（未 stage、未 commit）。
- 受保护报告 SHA-256（实测，与既定值一致）：
  `76667a28de154742ea24ec2b4b7d9fd54cf5c1ec26af0bbea2baf95ddc6bc629`

## 2. 运行时同步与 dry-run（Step 2）

- `ops/install.sh --dry` 先列差异，再 `ops/install.sh` 真实同步到 `~/.hotlens`；被覆盖文件先留 `.bak`。
- 本轮相对运行时更新：`ego/fetch-rebang.js`、`lib/xhs-item.mjs`；其余文件 `cmp` 一致。
- dry-run 采集（`--dry`，不上传）结果：小红书 10 条、拼多多 10 条、微信公众号 20 条；成功 3 / 服务 3 / 降级 0。
- dry-run 快照字段统计（小红书 `L4MdA5ldxD`）：`published=10`、`duration=9`、`interactions=10`、`thumbnail=0`。
  - 非视频条目不带 `duration_sec`；缺失字段不补零、不手填。
  - 图片门依据 `docs/reports/HotLens-boards-data-gate-2026-12-04.md`：`IMAGE_ENABLED=false`、`IMAGE_HOSTS=[]`；本轮小红书封面数为 0。

## 3. 真实快照发布与公开 API 校验（Step 3）

- 发布方式：R2 持久化（`publishSnapshot` 返回 `mode=r2`），耗时 3.8s；未回退 KV 写入。
- 公开接口 `https://api.hotlens.ai/v1/boards/L4MdA5ldxD` 实测统计：

| count | published | duration | interactions | thumbnails |
| --- | --- | --- | --- | --- |
| 10 | 10 | 9 | 10 | 0 |

- 断言：每条 `published_at` 可被 `Date.parse` 解析；存在的 `duration_sec` 均 > 0；`IMAGE_ENABLED=false` 下小红书 `thumbnails=0`。
- **抖音 / 哔哩哔哩未被本轮改动**（直接证据）：

| 榜单 | hashid | items | source_fetched_at | content_hash 前缀 | 发布前后对比 |
| --- | --- | --- | --- | --- | --- |
| 抖音 | `DpQvNABoNE` | 20 | 2026-12-14T14:00:10.317Z | `55e6c69f94bc` | 数据一致 |
| 哔哩哔哩 | `74KvxwokxM` | 100 | 2026-12-14T14:00:21.787Z | `c310b22a992a` | 数据一致 |

  发布前后逐字段比对：`source_fetched_at`、`last_success_at`、`content_hash`、`items` 完全一致；唯一差异为 `availability.age_seconds`（读取时按经过秒数派生的新鲜度年龄，非持久字段）。本轮 rebang 采集器只写 `rebang:0` 分片，不触碰这两个榜单。

## 4. 推送与 Pages 部署（Step 4）

- `git push origin main`：`b61e2b1..eb72583`。
- 本地 HEAD 与 `origin/main` 核对一致：`eb725832e6e64b7b67c5a1f782e55b3901d5ca0c`。
- 部署命令（按简报指定）：
  `npx wrangler pages deploy site --project-name=hotlens --branch=main --commit-dirty=true`
- Wrangler 版本：`4.170.0`。

| 部署项 | 值 |
| --- | --- |
| Deployment ID | `9cb0d46b-e749-45ea-986f-f19d6e277867` |
| 部署 URL | `https://9cb0d46b.hotlens.pages.dev` |
| 环境 | production |
| 分支 | main |
| 创建时间 | 2026-12-15T01:58:24.866873Z |

## 5. 线上非视觉校验（Step 5，无截图、无真实浏览器）

curl + Node 断言结果：**`non-visual online contract PASS`**。

| 校验项 | 结果 |
| --- | --- |
| `/boards.html` | 308 重定向到 `/boards`，最终 200 |
| `/boards` 应用挂载 | `id="board-list"` 存在 |
| 首页简报 / 入口 | `id="brief-app"` 存在，`href="/boards"` 存在 |
| 公开榜单 manifest | 34 个榜；`schema_version/categories/boards` 齐备 |
| 内部品牌泄露扫描 | `tophub|rebang|delivery_id|ledger` 在 `/boards` 与 manifest 中均未命中 |
| CSP | `script-src 'self'` 存在；`img-src 'self' data:`，无远程 `https:` 图片源 |
| Brief 响应 | `brief.boards` 为数组且 `brief.generated_at` 存在；4 个榜 |

- Brief 元数据：`generated_at=2026-12-14T01:10:23.369Z`。该快照由独立的上一路采集器产出，Task 11 未重新发布 Brief；其时间戳相对当日偏旧属已知状态，不影响本次 `/boards` 上线断言。

### 本轮自动化门（部署后复跑，直接证据）

- `npm test`：`# tests 197 / # pass 197 / # fail 0`（duration ~10.4s）。
- `npm run check:boards`：对外文案对账 34 榜 / 9 垂类，✅ 无漂移。
- `npm run check:registry`：registry 产物与代码一致（up to date）。

## 6. 回滚归档（Step 6，仅准备，未执行）

- 归档目录：`/var/folders/wv/5d7cdnsj03x9rvtdb420qm2c0000gn/T/hotlens-boards-rollback.OTf63H`
- 命令：`git archive e17d0e6 site | tar -x -C "$ROLLBACK_DIR"`。
- 校验：`$ROLLBACK_DIR/site/boards.html` **不存在**（旧站无独立榜单页面）；归档内仅旧版 `_headers / index.html / brief.js / boards 图标与 og.png` 等。
- 回滚状态：**prepared only（已准备，未执行）**。线上校验全部通过，未触发回滚。
- 若后续生产校验失败，可在同一凭证下部署归档目录：
  `npx wrangler pages deploy "$ROLLBACK_DIR/site" --project-name=hotlens --branch=main --commit-dirty=true`。
- 采集字段问题的回滚：恢复 `ops/install.sh` 生成的 `.bak` 运行时副本后重跑采集；保留 R2/KV 历史，不删除快照、不清空 localStorage。

## 7. 未验证项与顾虑（推测均已标注）

1. **未做真实浏览器 / 物理设备 / 视觉与读屏验证**：本次仅为非视觉契约校验；布局、交互、媒体播放、收藏与分享的端到端表现未在本次任务中通过。
2. **图片门 404 根因未验证**（沿用 Task 1 结论，未在本轮复测）：相对封面解析到源站后全部 404 HTML；`IMAGE_ENABLED=false` 期间前端不请求这些相对资源。若后续网络可取得完整页面，应重跑图片门脚本再决定是否开启。
3. **Brief 时间戳偏旧**：Task 11 未补发 Brief；是否需要随榜单调度刷新 Brief，属后续排期判断，本轮未改动。
4. **公开字段以本轮真实采集为准**：发布成功，未出现门拒绝分片；如后续轮次成功率低于 0.7 门限，系统将保留 last-good 并沿用旧 `source_fetched_at`，不会用空字段覆盖线上。
