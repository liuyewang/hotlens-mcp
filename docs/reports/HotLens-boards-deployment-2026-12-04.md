# HotLens 独立榜单 — 采集同步、发布、Pages 部署与真实浏览器验收报告（Task 11 + Task 12）

- 计划批次：2026-12-04 独立榜单（Task 1–11）；Task 12 真实浏览器验收与未验证缺口收口。
- 实际执行时间：2026-12-15（本地 CST，UTC+8）；线上部署记录时间 `2026-12-15T01:58:24.866873Z`。
- 基线：Task 10 独立评审结论 **APPROVED（静态 / 非视觉）**；Task 11 独立发布复核 **PASS（非视觉 / 静态）**。
- 范围：运行时 `$HOME/.hotlens` 同步、一份真实快照发布、`main` 推送与 Pages 部署、非视觉线上校验、ego 真实浏览器桌面 + 390px 模拟视口验收、回滚归档准备。
- 边界遵守：未读取、修改、暂存或提交 `海外用户体验报告-2026-12-03.md`；未执行 `wrangler deploy`、`npm publish`、新建 tag、Registry 发布、停用 Webhook 或新采集架构；未删除 R2/KV 快照，未远程清除浏览器 localStorage。
- 状态：Task 12 与 chips follow-up 均已提交并推送；最新 Pages 部署与线上非视觉复核见 §15。物理设备、完整无障碍和其他未实测项不作通过声明。

## 1. 提交基线（写入 / 部署前留存）

| 项 | 完整 SHA |
| --- | --- |
| pre-boards 回滚提交（`e17d0e6`，设计稿，无 `/boards` 实现） | `e17d0e61ccf05b74923694338e03ee69b7955037` |
| release 评审提交（`eb72583`） | `eb725832e6e64b7b67c5a1f782e55b3901d5ca0c` |
| 本地 HEAD / `origin/main`（Task 12 草稿前） | `91a007acf02160ffc7a7d9012b6bd5d5c32dbcca`（二者一致） |

- 工作区状态：无暂存改动；唯一未跟踪项为受保护报告（未 stage、未 commit）。
- 受保护报告 SHA-256（实测，与既定值一致）：
  `76667a28de154742ea24ec2b4b7d9fd54cf5c1ec26af0bbea2baf95ddc6bc629`

## 2. 运行时同步与 dry-run（Task 11）

- `ops/install.sh --dry` 先列差异，再 `ops/install.sh` 真实同步到 `~/.hotlens`；被覆盖文件先留 `.bak`。
- 本轮相对运行时更新：`ego/fetch-rebang.js`、`lib/xhs-item.mjs`；其余文件 `cmp` 一致。
- dry-run 采集（`--dry`，不上传）结果：小红书 10 条、拼多多 10 条、微信公众号 20 条；成功 3 / 服务 3 / 降级 0。
- dry-run 快照字段统计（小红书 `L4MdA5ldxD`）：`published=10`、`duration=9`、`interactions=10`、`thumbnail=0`。
  - 非视频条目不带 `duration_sec`；缺失字段不补零、不手填。
  - 图片门依据 `docs/reports/HotLens-boards-data-gate-2026-12-04.md`：`IMAGE_ENABLED=false`、`IMAGE_HOSTS=[]`；本轮小红书封面数为 0。

## 3. 真实快照发布与公开 API 字段覆盖（Task 11 / Task 12 复核）

- 发布方式：R2 持久化（`publishSnapshot` 返回 `mode=r2`），耗时 3.8s；未回退 KV 写入。
- 公开接口 `https://api.hotlens.ai/v1/boards/L4MdA5ldxD`（2026-12-15 实测）：

| count | published | duration | interactions | thumbnails |
| --- | --- | --- | --- | --- |
| 10 | 10 | 9 | 10 | 0 |

- 条目键：`rank, title, url, extra, description, published_at, duration_sec, interactions`；**无 `thumbnail` 字段**。
- 每条 `published_at` 可被 `Date.parse` 解析；存在的 `duration_sec` 均 > 0；`IMAGE_ENABLED=false` 下 `thumbnails=0`，无伪造封面。
- **抖音 / 哔哩哔哩未被本轮改动**（直接证据，Task 11 发布前后逐字段比对）：

| 榜单 | hashid | items | source_fetched_at | content_hash 前缀 | 发布前后对比 |
| --- | --- | --- | --- | --- | --- |
| 抖音 | `DpQvNABoNE` | 20 | 2026-12-14T14:00:10.317Z | `55e6c69f94bc` | 数据一致 |
| 哔哩哔哩 | `74KvxwokxM` | 100 | 2026-12-14T14:00:21.787Z | `c310b22a992a` | 数据一致 |

  逐字段 diff：`source_fetched_at`、`last_success_at`、`content_hash`、`items` 完全一致；唯一差异为 `availability.age_seconds`（读取时按经过秒数派生的新鲜度年龄，非持久字段）。本轮 rebang 采集器只写 `rebang:0` 分片，不触碰这两个榜单。

## 4. 推送与 Pages 部署（Task 11）

- `git push origin main`：`b61e2b1..eb72583`；本地 HEAD 与 `origin/main` 核对一致。
- 部署命令（按简报指定）：
  `npx wrangler pages deploy site --project-name=hotlens --branch=main --commit-dirty=true`
- Wrangler 版本：`4.170.0`。

| 部署项 | 值 |
| --- | --- |
| Deployment ID | `9cb0d46b-e749-45ea-986f-f19d6e277867` |
| 部署 URL | `https://9cb0d46b.hotlens.pages.dev` |
| 生产域 | `https://hotlens.ai/boards` |
| 环境 / 分支 | production / main |
| 创建时间 | `2026-12-15T01:58:24.866873Z` |

## 5. 线上非视觉契约（curl 只读复核，2026-12-15）

| 校验项 | 结果 |
| --- | --- |
| `/boards.html` 路由 | 308 → `location: /boards`，最终 HTTP/2 200，`content-type: text/html; charset=utf-8` |
| `/boards` 应用挂载 | 响应体含 `id="board-list"`（1 处） |
| 公开 manifest | 34 榜 / 9 垂类；键 `schema_version, categories, boards` |
| 首页 Brief / 入口 | 首页含 `id="brief-app"` 与 `href="/boards"`（Task 11 复核） |
| 内部标识泄露扫描 | `/boards` HTML 与 manifest 均未命中 `tophub/rebang/delivery_id/ledger/snapshot:rebang/ops/ego/xhslink/account_id/secret/token` |
| `/boards` 内联脚本 / 事件处理器 | 仅外链 `<script type="module" src="/js/boards.js">`（self）；无 `onclick=`/`onload=`；无 `style=` 属性 |
| Brief 响应契约 | `brief.boards` 为数组（4 榜）；`brief.generated_at=2026-12-14T01:10:23.369Z` |
| 预览部署 | `https://9cb0d46b.hotlens.pages.dev/boards` HTTP/2 200，`text/html; charset=utf-8` |

### 5.1 CSP 双分层（按线上响应头原样记录，修正 M-1 措辞）

线上 `/boards` 同时回送两条 CSP，按交集逐条强制：

1. 全局 `/*` 块：`default-src 'self'; connect-src 'self' https://api.hotlens.ai; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; upgrade-insecure-requests`
2. `/boards` 独立块：`default-src 'self'; connect-src 'self' https://api.hotlens.ai; img-src 'self' data:; script-src 'self'; style-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'; upgrade-insecure-requests`

- 独立块满足规格 §8：`script-src 'self'`、`style-src 'self'`、`object-src 'none'`；`img-src` 无远程 `https:`、无 `*`/`https:` 通配；`connect-src` 仅自身 + `api.hotlens.ai`。
- **措辞纠正（对应 Task 11 review M-1）**：含 `'unsafe-inline'` 的是全局 `/*` 块；`/boards` 独立块不含 `'unsafe-inline'`。交集强制下，全局块的 `'unsafe-inline'` 不会放宽独立块对 inline 的阻断。此前把全局块表述为 `/boards` 响应头属记录措辞误差，非部署缺陷。
- 双 CSP 头在 Pages 规则匹配下对独立块的完整生效，仍属 Task 8 I-1 后置项 / 真机-AT 复核范围（见 §9）。

## 6. 自动化门（chips follow-up 最新口径）

> **口径**：Task 12 原轮全量为 197/197；chips follow-up 新增 3 个 UI/manifest 测试，并包含采集 Task 1/2 已提交测试后，当前全量为 **216/216**。follow-up 独立审查复跑 focused 37/37、`npm test` 216/216、build、typecheck、registry 和生成检查；控制器另跑 `check:boards` 与 Node e2e。数量不把子集叠加。

| # | 命令 | 最新结果与证据归属 | 退出码 |
| --- | --- | --- | --- |
| 1 | `npm test` | `# tests 216 / # pass 216 / # fail 0`（实现者与 follow-up reviewer 均通过） | 0 |
| 2 | `npm run build` | `tsc` 无报错（双方） | 0 |
| 3 | `npm run typecheck:worker` | worker `tsc --noEmit` 无报错（双方） | 0 |
| 4 | `npm run check:registry` | `registry outputs are up to date`（双方） | 0 |
| 5 | `npm run gen:boards -- --check` | `README.md / site/index.html / site/boards-manifest.json` 均最新；34 榜（双方） | 0 |
| 6 | `npm run check:boards` | 基准 `api.hotlens.ai` 34 榜 / 9 垂类，无漂移（控制器） | 0 |
| 7 | `npm run test:e2e` | `FREE TIER PASSED` + `MCP SMOKE PASSED`；Node stdio，不是浏览器/设备证据（控制器） | 0 |
| 8 | `node ops/npm-smoke.mjs 0.10.1` | **本次 NOT MET**：`/brief` 的 Node fetch 连接/15 秒超时；用 curl 取得的真实 Brief 隔离准备阶段后，published `list_boards` 返回非 JSON 错误文本并在 `ops/npm-smoke.mjs:172` 解析失败。不是 PASS，也未据此断言 npm 包回归 | 1 |
| 9 | `git diff --exit-code e17d0e6 -- site/brief.js` | 零 diff | 0 |
| 10 | `shasum -a 256 "海外用户体验报告-2026-12-03.md"` | `76667a28…629`，与既定值逐字符一致 | 0 |

口径补充：e2e 与 npm smoke 均为 **Node stdio 子进程**（本地 `dist` / 已发布 npm 包 + 线上 API），**不是真实浏览器、不代表物理设备 / 真实视口验收**。`0.10.1` 早前 PASS 只保留为历史证据，本次失败不翻案、不掩盖。

### 6.1 数据门判定与影响（Task 1 结论沿用）

- 图片门 **FAIL**：两条候选封面解析到 `rebang.today` 后均 404（HTML 响应，非 `image/*`）；门结论 `IMAGE_ENABLED=false`、`IMAGE_HOSTS=[]`。
- 影响：快照不写 `thumbnail`，前端不渲染相对封面资源；文本 / 互动数 / Published / 时长等字段不受阻塞。404 根因**未验证**（两次 curl 均 45s 超时，未取到完整 SSR）；若后续网络可取得完整页面，应重跑图片门再决定是否开启。

## 7. 真实浏览器验收（Task 12，ego lite，无截图）

### 7.1 浏览器身份

| 项 | 值 |
| --- | --- |
| ego lite 版本 | `0.6.4.33`（`updateAvailable: false`） |
| UA | `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36` |
| 平台 / 语言 | `MacIntel`；`zh-CN` |
| `navigator.share` / `clipboard.writeText` / `localStorage` | 均存在 / 可访问 |

> 以下结果仅来自上述 ego lite Chromium 实例；桌面与 390px 均为同一浏览器内视口 / 模拟，**不是**物理设备验收。

### 7.2 桌面视口（实测 `1423 × 839`）

| 指标 | 基线（Entertainment） |
| --- | --- |
| `path` | `/boards` |
| `horizontalOverflow` | `false`（`scrollWidth 1423 = innerWidth 1423`） |
| `cards`（`.board-card`） | `68` |
| `smallTargets`（button/a/input 任一边 < 44px） | `180`（**实测低于 44px 命中区门槛，见下注**） |
| `internalText` | `false` |
| 状态栏 / 标题 | `Showing 12 of 180 items` / `Douyin` |
| `.board-media` / `.board-expand` / share / save | `0` / `46` / `68` / `68` |
| `#load-more` hidden | `false` |

> **44px 命中区实测定性（O-1，对照 spec §11.3 / §6.2「按钮至少 44px」）**：基线 `smallTargets=180` 表示有 180 个可见 button/a/input 的任一边 < 44px，是**实测未达 44px 验收门槛的偏差**，不是通过项。计数含标题文本锚点与 share/save 按钮；share/save 按钮无 CSS 命中区规则，是主要贡献项。该偏差在桌面与 390px 均存在；真机 / 键盘 / AT 复测前**不得**标注 §11.3 命中区通过，本轮维持 Minor 沿用既有 triage。若真机复测仍 <44px，应升 Important。

交互实测：

- **Load more**：前 `68` cards / `Showing 12 of 180`；点击后 `104` cards / `Showing 24 of 180`；分页窗口 `PAGE_SIZE=12`。
- **Expand**：首板 `.board-expand` 前 `Expand` / `aria-expanded=false` / 面板 `hidden=true`；点击后 `Collapse` / `aria-expanded=true` / 面板 `hidden=false`；状态与 `aria-expanded` 同步。
- **分类切换 → Technology**：`114` cards / `Showing 12 of 217 items` / 标题 `36Kr`；`horizontalOverflow=false`；`internalText=false`；`smallTargets=282`（同样 <44px，未达门槛）；平台 chips 10 个（线上 `36Kr` 标签重复 2 次；源码标签已于 follow-up 改为唯一名，待下次部署生效，见 §14）；`.board-media=0`；`.board-expand=77`；share/save `114`。激活方式为 DOM `.click()`；follow-up 复测判定该次「指针命中被拦截」为按钮滚出视口后的测试流程假象，见 §9.2 与 §14。
- **平台 / 榜单切换 → 36Kr**：`8` cards / `Showing 8 of 8 items`；`smallTargets=20`（<44px，未达门槛）；首个 `36Kr` chip `aria-pressed=true`；线上重复标签计数 `2`（源码已改唯一名，待部署生效）；`.board-expand=0`；share/save `8`；`#load-more hidden=true`。
- **搜索（无结果）**：乱码词 `0` cards；空态 `No results in this board`；出现 `Clear search` 按钮。
- **搜索（真实词）**：token `费水？` → `1` card；无空态文案。
- **图片错误兜底**：线上 `.board-media=0`；图片门关闭，不渲染 `<img>`；源码 `onerror` 移除图片路径在线上未被触发。
- **存储可用性**：`localStorage` 可访问，`favoritesStored=false`；存储禁用 / 损坏 / 私有模式降级路径未在线上强制触发。
- **分享 / 剪贴板**：点击首板 `.board-share` 后浏览器弹出剪贴板访问权限提示；本轮未批准、未拒绝、未读取剪贴板。授权结果、真实写入、原生分享面板、Range/Selection 选中与手动链接路径均未验证。

### 7.3 390px 模拟视口（CDP `Emulation.setDeviceMetricsOverride`，`390 × 844`，mobile，DSF 2）

> 仅证明该浏览器内响应式 CSS 与布局；不等同物理手机。

| 指标 | 基线（Entertainment） | Technology | 36Kr |
| --- | --- | --- | --- |
| `innerWidth × innerHeight` | `390 × 844` | `390 × 844` | `390 × 844` |
| `scrollWidth` | `390` | `390` | `390` |
| `horizontalOverflow` | `false` | `false` | `false` |
| `cards` | `68` | `114` | `8` |
| `smallTargets` | `180` | `286` | `21` |
| 状态栏 | `Showing 12 of 180` | `Showing 12 of 217` | `Showing 8 of 8` |
| `.board-media` | `0` | `0` | `0` |
| `.board-expand` | `46` | `77` | `0` |
| `#load-more` hidden | `false` | `false` | `true` |
| `internalText` | `false` | `false` | `false` |

- 搜索（无结果，390px）：`0` cards；`No results in this board`；`Clear search` 按钮。
- 390px 下 Expand 在 36Kr 板无描述面板可切换；Load more 在 36Kr 板已到底。Expand 开合行为已在桌面视口实测通过。

## 8. 版本口径（历史事实，未翻案）

- `0.10.0`：历史 pinned 验收 **NOT MET**。最后一步 `brief_note` 正则断言失败（见 `HotLens-双路径UX优化验收-2026-12-04.md` §8.1）。本轮未运行 `0.10.0`，未 unpublish / 覆盖 / 改 tag；未将其描述为通过。
- `0.10.1`：当前 published npm 基线，未重新发布；早前 smoke PASS 仅为历史证据。chips follow-up 恢复后本次 smoke **NOT MET**：真实 `/brief` 的 Node fetch 超时；以 curl 取得的真实 Brief 隔离准备阶段后，`list_boards` 仍返回非 JSON 错误文本。不得写成当前通过，也不据此单独断言 npm 包发生回归。
- 本轮未 `npm publish`、未打新 tag、未发布 Registry、未 `wrangler deploy`、未停用 Webhook、未上新采集架构。

## 9. 未验证清单（不得因本轮浏览器 / curl 标通过）

### 9.1 设备 / 平台 / 系统能力（简报固定项）

- 物理 iOS 设备：**未验证**
- 物理 Android 设备：**未验证**
- iOS/Android 系统分享面板：**未验证**
- 真实剪贴板授权提示：**未验证**（权限提示曾弹出；批准 / 拒绝结果与真实剪贴板写入未验证）
- VoiceOver / NVDA / TalkBack 读屏：**未验证**
- 真实用户发现率、转化率与留存：**未验证**

### 9.2 本轮浏览器内未覆盖项

- **44px 命中区实测偏差（O-1，对照 spec §11.3 / §6.2）**：桌面基线 `smallTargets=180`、Technology `282`、36Kr `20`；390px 基线 `180`、Technology `286`、36Kr `21`。这些元素实测任一边 <44px，**未达 44px 验收门槛**；真机 / 键盘 / AT 复测前不得标 §11.3 通过，不淡化、不记为通过。
- **分类 / 平台 chips 指针命中（follow-up 复测纠正）**：Task12 记录的 `rect y=-25.4`「被上层元素拦截」，经 follow-up 在真实浏览器复测为按钮滚出视口（off-viewport）后的命中假象——目标在视口内时 `elementFromPoint` 即该 chip，真实 pointer 坐标点击可正常切换分类；滚出视口时命中返回 `null` / 被覆盖。根因是测试流程（未先 `scrollIntoView`），非 sticky header 或 CSS 拦截 bug，无需 CSS 修复（证据见 §14 与 `task-12-followup-report.md`）。真机触摸 / 键盘命中仍未验证。
- 键盘 Tab / Enter / Space 操作链、focus-visible 可见性：本轮未走键盘序列；仅对实际浏览器判定，不等同完整无障碍审计。
- 文本对比度实算：未做；颜色对证据不等于 AT 审计。
- **收藏保存 / 清除 / 持久化（O-3，对照 spec §11.4）**：本轮仅记录 `favoritesStored=false`，未实测 Save 收藏、Remove 取消、Clear saved 及其确认弹窗、跨分类读取已收藏项、刷新后持久化。该路径仅由注入 fake storage 的单测覆盖，真实浏览器内未验证。
- 存储禁用 / 损坏 / 配额 / 私有模式下的会话降级：未强制触发；线上 `localStorage` 可读。
- 图片错误兜底（`onerror` 移除 `<img>`）：线上无图可触发；相对封面 404 根因**未验证**。
- 慢网、离线、503、空分类、空板、无搜索结果、stale / degraded / 图片过期或拒绝热链降级：未覆盖。
- 采集可选字段后续轮次线上命中率；离线 fixture 时效：未验证。
- 双 CSP 头在 Pages 规则匹配下对 `/boards` 独立块的完整生效：待真机 / AT 复核。

## 10. 回滚归档（prepared only，未执行）

- 归档目录：`/var/folders/wv/5d7cdnsj03x9rvtdb420qm2c0000gn/T/hotlens-boards-rollback.OTf63H`
- 命令：`git archive e17d0e6 site | tar -x -C "$ROLLBACK_DIR"`。
- 校验：`$ROLLBACK_DIR/site/boards.html` **不存在**（旧站无独立榜单页面）；归档内仅旧版 `_headers / index.html / brief.js / boards 图标与 og.png` 等。
- 回滚状态：**prepared only（已准备，未执行）**。线上校验与本轮浏览器验收未触发回滚。
- 若后续生产校验失败，可在同一凭证下部署归档目录：
  `npx wrangler pages deploy "$ROLLBACK_DIR/site" --project-name=hotlens --branch=main --commit-dirty=true`。
- 采集字段问题的回滚：恢复 `ops/install.sh` 生成的 `.bak` 运行时副本后重跑采集；保留 R2/KV 历史，不删快照、不清远端 localStorage。

## 11. 独立复核结论

- **Task 12 Step 3 fresh deployed-artifact review（`.superpowers/sdd/2026-12-04-hotlens-independent-boards/task-12-review.md`）Verdict：APPROVED（条件性）**。
  - 已实测的非视觉契约、桌面与 390px 模拟视口布局、Load more / Expand / 搜索状态机，经独立代码 + curl + 原始日志复核通过；**无 Critical、无已证实 Important**。
  - 条件：报告需先修 O-1～O-4 归类与清单缺口（本稿已对应修订）；物理设备、系统分享、剪贴板授权写入、读屏、存储 / 图片 / 慢网降级与收藏持久化仍为未验证，不构成完整设备 / 无障碍验收。
  - Minor M-1～M-5 不阻断本次上线；其中 M-2（44px 命中区）与 M-3（chip 指针命中）在真机 / 键盘 / AT 复测前保持未验证，不得标 §11.3 / §11.4 / §11.7 通过。
- **Task 11 独立发布复核**（`task-11-review.md`）Verdict：**PASS（非视觉 / 静态发布复核通过）**；无 Critical、无 Important；真实浏览器 / 物理设备 / 线上响应头 AT 表现仍未验证。Minor M-1～M-4 不阻断上线。

## 12. 观察到的次要问题（记录，不在 Task 12 扩大前端修复）

1. **平台 chips 重复公开标签（O-2；follow-up 已修复并上线）**：Task12 当时线上 manifest 存在两对重复标签——`36Kr` ×2（`Q1Vd5Ko85R`、`qndgNRZvLl`，tech）；`Taobao/Tmall` ×2（`yjvQDpjobg`、`7Gdab3peQy`，shopping）。follow-up 已改为描述性唯一名并增加同垂类唯一守卫；最新线上证据见 §15。
2. **chips 滚出视口后的命中（follow-up 纠正，非 CSS 拦截 bug）**：Task12 记录 `y=-25.4` 指针被拦截；复测确认按钮滚出视口后 `elementFromPoint` 返回 `null` / 被覆盖，`scrollIntoView` 回到视口内后真实 pointer 点击正常激活。根因为测试流程，未改 CSS；sticky header 未压住 chip（header 高 54.6px，chip 复位后 y=88.6px）。
3. **空 description 保留为空串键**（沿用 Task 11 review M-4）：展示层不渲染空文案；数据卫生小瑕疵，非伪造字段。
4. **Brief 时间戳偏旧**：`generated_at=2026-12-14T01:10:23.369Z`；Task 11 未补发 Brief，是否随榜单调度刷新属后续排期。

## 13. Task12 follow-up（2026-12-15）复核纠正

完整日志见 `.superpowers/sdd/2026-12-04-hotlens-independent-boards/task-12-followup-report.md`。

- **重复标签（已修复并部署）**：`Q1Vd5Ko85R` → `36Kr 24-Hour Hot List`；`qndgNRZvLl` → `36Kr Most Saved`；`yjvQDpjobg` → `Taobao/Tmall Best Sellers`；`7Gdab3peQy` → `Taobao/Tmall Daily Deals`。34 榜 / ids / categories / 注册表原始 name 不变；生成产物（README、index.html、boards-manifest.json）已同步；manifest 构建器新增同垂类标签唯一守卫，重名直接报错。最新部署证据见 §15。
- **指针命中根因**：复测为 off-viewport 测试流程假象，非产品 / CSS bug；未改前端样式。真机触摸、键盘 Tab/Enter/Space、AT 复测仍未验证。
- **未做**：未 npm publish / 打 tag / 发 Registry / `wrangler deploy` / 停 Webhook；采集架构与 Worker 未动。

## 14. 边界遵守核对

- 受保护报告 `海外用户体验报告-2026-12-03.md`：全程未读内容、未修改、未暂存、未提交；SHA-256 实测一致。
- 未改采集架构 / Worker，未发布 npm；站点仅同步四个公开显示名及对应生成文案。原 Task 12 未再部署；chips follow-up 的 Pages 部署见 §15。未删 R2/KV 快照；未远程清浏览器 localStorage。
- 未伪造物理设备、系统分享、真实剪贴板授权或读屏结果。
- 报告不声称物理设备 / 完整无障碍验收通过；真实 Chromium 仅覆盖明确记录的桌面与模拟视口行为。

## 15. Chips follow-up 部署与线上复核（2026-12-15）

- 独立审查：`task-12-followup-review.md` 最终 **APPROVED（可部署）**；focused 37/37、全量 216/216、build / Worker typecheck / registry / 生成检查通过。当前 `0.10.1` smoke 仍按 §6/§8 记为 NOT MET，不作为本次 Pages 标签修复的通过项。
- 审查并部署的 source：`267ad24`；实际标签/生成修复 commit：`f5f2062`。
- 最新 Deployment ID：`17664b02-9b49-4e99-844c-68c2c96c8b36`；部署 URL：`https://17664b02.hotlens.pages.dev`；生产页：`https://hotlens.ai/boards`。
- 线上 manifest 与本地 `site/boards-manifest.json` 深度相等，34 榜不变；四个 hashid 分别返回上述四个唯一名称。
- `/boards.html` 实测 HTTP 308 → `/boards` HTTP 200；首页 `brief-app` 与 `/boards` 入口仍在；`/boards` 双 CSP 头保持独立严格块，`img-src 'self' data:`，无远程 https 通配；公开 HTML/manifest 未出现内部聚合、delivery 或 ledger 标识。
- 本轮专属回滚归档：`/var/folders/wv/5d7cdnsj03x9rvtdb420qm2c0000gn/T/hotlens-boards-chips-rollback.xJOf4L`，来自 `git archive 730e14a site`，保留上一版 `/boards`；**prepared only，未执行回滚**。原 `e17d0e6` 全站回滚点仍按 §10 保留。
- 未重新运行真实浏览器：上线核验为 curl + Node 断言，不冒充视觉、真机或 AT 通过；pointer 的真实 Chromium 证据沿用 §14，未做无依据 CSS 改动。
