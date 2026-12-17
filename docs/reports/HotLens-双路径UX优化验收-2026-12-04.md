# HotLens 双路径 UX 优化验收报告（2026-12-04）

> 时点证据快照：本报告记录 2026-12-04（Asia/Shanghai）发布后验收的直接证据与未验证项，不承担当前事实入口；当前口径以持续维护文档和最新实测为准。
>
> - 基线：`5ce49cc0c4c862c680a5231ecaef21c6f0e55228`（`npm test` 69/69）；验收时本地与 `origin/main` 同为 `e1d15731ac9832ffc12bae8ac5fee860617643f9`。
> - 范围：可信首访 MCP 目录 + 官网真实英文简报 + 文档归档；未改 Worker / R2 / KV 数据面，未新增 tophub 收费请求、分析追踪或模型调用。
> - 验收环境：本地 macOS（完全访问模式）；线上核验为非视觉 `curl` / Node 取数，未使用真实浏览器或物理设备。

## 1. 验收结论

- **当前 latest 版本 `0.10.1`：验收 YES。** 本地回归 103/103、在线 selfcheck 8/8、发布 smoke `0.10.1` PASS；线上站点、`/brief`、`/v1/catalogue`、npm latest、MCP Registry、两个发布流水线结论均与预期一致。
- **不可变历史版本 `0.10.0`：原始 pinned 验收 NOT MET。** 同一发布 smoke 在最后一步 `brief_note` 正则断言失败；该失败属于已发布、不可变的历史产物，未 unpublish、未覆盖、未改 tag、未放宽检查。详见 §8。
- 本报告只做验收记录与文档归档：未改生产代码、测试、版本、tag、站点，未重新部署 Pages / Worker，未发 npm。

## 2. 任务完成表（Task 1–7）

| 任务 | 目标 | 结论 | 关键提交 / 证据 |
|---|---|---|---|
| Task 1 | Curated MCP 目录与发现契约：固定 34 榜，删除上游 `/nodes` 长尾回退，版本化磁盘缓存，`catalogue_source` 标注 | 完成 | `7d541cf`（首版）→ `7f20c4e`（修 catalogue_source 来源契约）→ `c15be36`（拼多多窄别名匹配）；`src/sources/catalog.ts`、`src/tools/listBoards.ts`、`src/tools/listHotTopics.ts`、`test/catalog.test.ts`、`test/mcp-fallback.test.ts` |
| Task 2 | 诚实接入文案与英文边界：完整 stdio 配置、Node 18 提示、首条提示词、统一定位文案 | 完成 | `7206cf5`（首版）→ `bdca5ad`（默认测试 glob 纳入 `*.test.mjs`）；`README.md`、`package.json`、`server.json`、`site/index.html`、`test/public-experience.test.mjs` |
| Task 3 | 官网真实 Live Brief：纯函数归一化 + 有界取数 + 可访问渲染，失败不插示例数据 | 完成 | `9d1ddac`（首版）→ `53edc43`（CSP connect-src 放行 + http(s) 来源白名单）；`site/brief.js`、`site/index.html`、`site/_headers`、`test/site-brief.test.mjs` |
| Task 4 | 移动端导航、对比度、表格横滚、Copy 反馈 | 完成 | `f780af0`（首版）→ `83585b7`（null 守卫、DOM fake 运行时测试、Hero 双 CTA、表格 CSS 锁定）；`site/index.html`、`test/public-experience.test.mjs` |
| Task 5 | 时点报告归档：两份根目录报告移入 `docs/reports/`，索引更新 | 完成 | `94fdac0`；两份报告 R100 重命名，`docs/README.md`、`docs/reports/README.md`、`test/docs-layout.test.mjs` |
| Task 6 | 发布 smoke、全量验证、版本与发布流水线 | 完成（含一轮 hotfix） | 发布候选 `9f11e09` / tag `v0.10.0`；hotfix `ee90320`（category note 补 `brief` 关键词）→ `0c28bb5` / tag `v0.10.1`；审查修复 `e1d1573`（smoke 缓存隔离 + docs/06 措辞）；`ops/npm-smoke.mjs` |
| Task 7 | 发布后验收与最终 UX 报告 | 完成（本报告） | 仅本报告与 `docs/reports/README.md` 索引更新；对应提交 `docs: record trustworthy first-run acceptance` |

## 3. 实测证据（命令 / 退出码 / 时点）

时点：2026-12-04 13:26–13:28（Asia/Shanghai）。日志落于 `/tmp/hl-*.log`。

### 3.1 本地回归 `npm test`

- 命令：`npm test`（`node --import tsx --test test/*.test.ts test/*.test.mjs`）
- 退出码：**0**
- 结果：`# tests 103 / # pass 103 / # fail 0`（`# suites 2`，duration ≈ 443 ms）。
- 证据日志：`/tmp/hl-npm-test.log`。

### 3.2 在线 selfcheck `npm run selfcheck`（非 `--offline`）

- 命令：`npm run selfcheck`
- 退出码：**0**
- 结果：**全部通过（8 项）**——单元测试 103 全过；构建 tsc 无错误；文案对账一致；榜表 README / 官网表格与线上一致；死代码 34 模块均有引用；线上结构 34 榜 / 9 垂类（标签相加 38）；版本一致 `0.10.1`，与 npm latest 相同；文档数字与线上一致。
- 证据日志：`/tmp/hl-selfcheck.log`。

### 3.3 发布 smoke `node ops/npm-smoke.mjs 0.10.1`

- 命令：`node ops/npm-smoke.mjs 0.10.1`
- 退出码：**0**
- 输出：`[child] hotlens-mcp v0.10.1 running on stdio` / `RELEASE SMOKE PASSED: hotlens-mcp@0.10.1`。
- 断言覆盖：5 个工具名齐全；`total_boards=34`；拼多多 `total_matching=1`；首榜读取 `count>0`；英文 news 路径 `brief_note` 命中 `/brief|untranslated/i`。
- 证据日志：`/tmp/hl-smoke-0.10.1.log`。
- 按任务要求未再跑 `0.9.0` / `0.10.0`；其结果引用 Task 6 审查实测（见 §8）。

### 3.4 线上站点与 API（非视觉核对）

| 检查 | 结果 | 证据 |
|---|---|---|
| `https://hotlens.ai/` | HTTP 200，26 223 字节；含 `id="brief-app"`、`"mcpServers"`、`href="#install"`、`/brief.js`、`role="status"` | `/tmp/hl-index.html`；与 `HEAD:site/index.html` blob 一致（SHA-256 `c7f6691c…85b9cd`） |
| `https://hotlens.ai/brief.js` | HTTP 200，7 486 字节；`node --check` 语法通过；与本地 `site/brief.js` blob 一致（SHA-256 `b1196375…60be66`） | `/tmp/hl-brief.js` |
| Pages 别名 `https://ef2ab53c.hotlens.pages.dev/` | HTTP 200，26 223 字节，含 `#brief-app` | `/tmp/hl-pages.html` |
| `GET https://api.hotlens.ai/brief` | HTTP 200，`Access-Control-Allow-Origin: *`；扁平信封 `{date, generated_at, model, note, boards}`；用本地 `site/brief.js` 的 `normalizeBrief` 解析：**4 boards，stale=false**，`generated_at=2026-12-04T01:10:43.377Z`；平台 weibo/douyin/zhihu/bilibili 各 5 条 | `/tmp/hl-brief-verify.log` |
| `GET https://api.hotlens.ai/v1/catalogue` | HTTP 200；**34 boards，恰好 9 类**：community、ent、finance、general、government、news、newspaper、shopping、tech | `/tmp/hl-catalogue.json` |

### 3.5 源站与发布流水线

| 检查 | 结果 | 时点 / 证据 |
|---|---|---|
| npm latest | `npm view hotlens-mcp@latest version` → **`0.10.1`**；`0.10.1`、`0.10.0` 元数据均 HTTP 200 | 2026-12-04 13:28 |
| MCP Registry | `registry.modelcontextprotocol.io/v0/servers?search=hotlens` 版本列表**含 `0.10.1` 与 `0.10.0`**；条目名 `io.github.liuyewang/hotlens-mcp`，description 为定位文案原文 | `/tmp/hl-registry.json` |
| Git 本地 / 远程 refs | `v0.10.0` → `9f11e091f5d0c512a07757667ed467ba10972edb`；`v0.10.1` → `0c28bb51c2eef31d35027b6519f41a537cec48b3`；`origin/main` = `e1d15731…`；远程 tag 总数 12 | `git ls-remote` |
| Publish run `47269496766` | event `push`，ref `v0.10.0`，headSha `9f11e091…`，标题 `chore: prepare the curated first-run release`，workflow `Publish`，status completed，**conclusion success** | `gh run view` |
| Publish run `47270675408` | event `push`，ref `v0.10.1`，headSha `0c28bb51…`，标题 `chore: release 0.10.1`，workflow `Publish`，status completed，**conclusion success** | `gh run view` |

> 说明：流水线 `success` 仅表示 npm / Registry 发布动作成功；不等同于 `0.10.0` 版本的验收 smoke 通过（§8 单独记录该残留偏差）。

## 4. 测试规模：69 → 103（口径说明）

- 基线 `5ce49cc`：**69/69**；验收时：**103/103**。
- 演进（来自 SDD ledger，逐项全量回归数）：69 → 74（Task 1）→ 77 → 78（Task 2）→ 93（Task 3）→ 101（Task 4）→ 102（Task 5）→ **103**（`0.10.1` 补 1 条 category note 回归测试）。
- **口径**：`test/public-experience.test.mjs`、`test/site-brief.test.mjs`、`test/docs-layout.test.mjs` 三个 mjs 子集合计 25/25，**已包含在 103 之内，不另行加总**；不得写成 `103 + 25 = 128`。

## 5. 变更路径与 blob hash 清单（基线 `5ce49cc..` 验收文档提交）

计划文件清单原列 17 项；实际执行中经三轮审查修复与一轮 hotfix，落到 **22 个产品 / 文档路径**（下表），外加本验收报告与 `docs/reports/README.md` 索引两个验收提交文件。下表 hash 为 `HEAD=e1d1573` 树中最终 blob；不硬凑计划的 17 项。

### 5.1 修改（M，13）

| 路径 | 最终 blob hash（HEAD 树） |
|---|---|
| `README.md` | `03b93fc3ddd5410ceec18d62452ddafcece1fe99` |
| `docs/06-上游数据源-计费与Webhook.md` | `a37330d918190b5e97958d2a59b2536129501faf` |
| `docs/09-发布流程与凭证.md` | `816f97009b9bc5905c7ab934d30fc393c078e12e` |
| `docs/README.md` | `58956d8e7edf64e8cd2419a1ddab45318a54a670` |
| `package-lock.json` | `ffdd41b7e882e0fad53b60fb6ffd84d85f8cdcba` |
| `package.json` | `67d22610923bb05b2f5c16d15e45d74f267008c0` |
| `server.json` | `04db990cad0c007f971cd13fbfd590845ac7aab8` |
| `site/_headers` | `4ca11026f5f529fd1fcab9de26234e842af35d08` |
| `site/index.html` | `c83df554d9da0aef9ce78a807dfbc75f27e1ecee` |
| `src/sources/catalog.ts` | `87e67533e4b71d90668dba1d2772a4bf4be8be76` |
| `src/tools/listBoards.ts` | `d961984c3595052bab6e018e44d3e913f5fdf2f0` |
| `src/tools/listHotTopics.ts` | `9d9b540fac8f3d43b968bf2f25e15f7afc54498e` |
| `test/mcp-fallback.test.ts` | `553e2776cca5502ec0a1c65020e55fa38cb438d6` |

### 5.2 重命名（R100，2；内容零改动）

| 旧路径 → 新路径 | 最终 blob hash（HEAD 树） |
|---|---|
| `HotLens-R2迁移验收报告-2026-12-03.md` → `docs/reports/HotLens-R2迁移验收报告-2026-12-03.md` | `5a7e7ce4bb2af639678566ef8b5b8a1e1c3db79a` |
| `HotLens-项目接手评审与技术说明书-2026-12-03.md` → `docs/reports/HotLens-项目接手评审与技术说明书-2026-12-03.md` | `35edcb4f47831cb59ef6486ec9743a50b01680c2` |

### 5.3 新增（A，7）

| 路径 | 最终 blob hash（HEAD 树） |
|---|---|
| `docs/reports/README.md` | `61946228e0c49bf67e9ee7e54f15bcbd4e6a0af7` |
| `ops/npm-smoke.mjs` | `028ea79cde2b44c2ed2f1d1ebc038805ac855d49` |
| `site/brief.js` | `4b08cb8cdb512d1a2fc2243af9d45aa7a13ee0e4` |
| `test/catalog.test.ts` | `65e9655588b0a6e03360b96f9b2952d606674494` |
| `test/docs-layout.test.mjs` | `35c7e41e0699e60186518a4b10b2bd9c0216a2fc` |
| `test/public-experience.test.mjs` | `ba74243747767f494b65c0a357b5f17ae5015c8b` |
| `test/site-brief.test.mjs` | `3e289518d9ef35da4e047c8dbaaf099d7b3597bd` |

### 5.4 验收提交文件（本提交新增 / 修改）

- 新增：`docs/reports/HotLens-双路径UX优化验收-2026-12-04.md`（本报告）。
- 修改：`docs/reports/README.md`（增加本报告索引链接）。
- 两个文件的 blob 以验收提交树为准；提交后由收尾 `git ls-tree` 复核。

## 6. 二阶 / 三阶影响（恰好五项）

1. **目录长尾收窄**：公开 MCP 发现范围固定为 34 个可读 curated 榜，不再暴露上游数千长尾条目；依赖长尾的用户行为改变，后续若有真实需求再设计显式 upstream scope。
2. **`/brief` 读取增加，但不新增 tophub 收费请求**：官网组件只读 `GET /brief`，未触发上游目录分页或新的 tophub 调用；KV / 快照读取额度仍需随真实流量观察。
3. **来源 / stale 成为长期契约**：公开模型生成内容会放大错误影响，页面长期展示生成时间、「AI-generated English context; verify the source」与 >36h 的 stale 提示，不得在后续版本弱化或省略。
4. **旧 GitHub 深链可能失效**：两份根目录报告移入 `docs/reports/`，仓库内引用已同步；指向旧根路径的外部旧链接不保证继续有效。
5. **新前端 / 文档测试维护成本**：新增组件状态测试与报告索引维护成本，但不增加新的线上数据管道；后续改站点结构需同步更新静态断言与文档清单。

## 7. 验收 Checklist（逐项 YES / NO + 证据）

| # | 验收项 | 结论 | 证据 |
|---|---|---|---|
| 1 | MCP 目录固定 34 榜 / 9 垂类，失败不回退上游 3,992 榜 | **YES** | selfcheck「线上结构 34 榜 / 9 垂类」；线上 `/v1/catalogue` 实测 34 / 9；smoke `total_boards=34` |
| 2 | 拼多多查询只返回当前可读榜（`total_matching=1`） | **YES** | smoke `0.10.1`：`total_matching=1`，命中 curated 拼多多榜 |
| 3 | README / 官网提供完整 stdio 配置、Node 18 提示与首条提示词 | **YES** | 首页含 `"mcpServers"`；`test/public-experience.test.mjs` 静态断言通过 |
| 4 | 定位文案三处一致：`34 Chinese boards, a free English daily brief, and optional BYOK explanations.` | **YES** | `package.json` / `server.json` / Registry description 一致；`check:registry` 通过 |
| 5 | 官网 Live Brief 读真实 `/brief`，失败时不插入 illustrative 数据 | **YES** | 实测 `/brief` 200 + CORS `*`，`normalizeBrief` 解析 4 板；`test/site-brief.test.mjs` 覆盖 HTTP / 畸形 / 空态 / 错误重试 |
| 6 | 简报展示生成时间、AI 来源提示与 stale 状态 | **YES** | `site/brief.js` 渲染 `generatedAt` 与 AI 提示；stale 阈值 36h；实测 `stale=false` |
| 7 | 窄屏保留 Brief / Install 导航，榜单表可横滚可聚焦，次要文字对比度 ≥4.5:1 | **YES（静态）** | `test/public-experience.test.mjs` 结构与对比度断言通过；**真实浏览器 / 真机布局未验证**（见 §9） |
| 8 | Copy 按钮成功 / 失败均有可读反馈，剪贴板不可用回退选中文本 | **YES（静态 + DOM fake）** | null 守卫与 DOM fake 运行时测试通过；**真实剪贴板权限 / Range / Selection 未验证**（见 §9） |
| 9 | 两份根目录报告移入 `docs/reports/`，文档索引同步 | **YES** | R100 重命名；`test/docs-layout.test.mjs` 通过；`docs/README.md` 含 `reports/` 与 `superpowers/specs/` 入口 |
| 10 | Pages 部署、tag、npm、MCP Registry 发布到位 | **YES** | 两 Publish run `success`；npm latest `0.10.1`；Registry 含 `0.10.1`；tag refs 与 headSha 核对一致 |
| 11 | 未改 Worker / R2 / KV 数据面，未新增 tophub 收费请求 | **YES** | `5ce49cc..HEAD` diff 无 `worker/`、无凭证 / 环境文件；组件只读 `/brief` |
| 12 | 受保护用户报告未修改 / 移动 / 跟踪 / 上传 | **YES** | 收尾 `git status` 仅余该未跟踪文件；SHA-256 `76667a28…c629`（见 §10） |
| 13 | 真实浏览器 / 物理设备布局 | **NO — 未验证** | 本轮仅非视觉 `curl` / Node / 静态 DOM 断言，未在真实浏览器或真机操作；不得视为已通过 |
| 14 | 真实用户转化、留存、点击反馈 | **NO — 未验证** | 未配置分析追踪，无任何用户行为数据；不得编造转化率或反馈结论 |

## 8. Residual Release Deviation（残留发布偏差，显著记录）

### 8.1 `0.10.0`：原始 pinned 验收 NOT MET（不可变历史版本）

- **事实**：对已发布 `hotlens-mcp@0.10.0` 跑同一发布 smoke，工具列表 / 34 榜 / 拼多多命中 / 首榜读取均通过，最后一步 id=5 英文 news 路径 `brief_note` 正则断言失败：

  > `AssertionError [ERR_ASSERTION]: The input did not match the regular expression /brief|untranslated/i.`

- **根因**：`src/tools/listHotTopics.ts` 分类（category）分支 note 原措辞为 "that morning's capture"，不含 `brief` / `untranslated` 关键词；全量路径 note 含 `brief` 可命中。
- **处置（未放宽、未虚构）**：`0.10.0` 包体与 tag 不可变，**未 unpublish、未覆盖、未改 tag**；smoke 正则未删除、未放宽；未手写或虚构简报翻译 / 标题。修复以 `0.10.1` patch 发布：仅把 "that morning's capture" 改为 "that morning's **brief** capture"，并补 1 条真实 handler + 真实 store 的回归测试后 `npm test` 103/103。
- **结论口径**：**pinned `0.10.0` 验收 NOT MET**；**current latest `0.10.1` 验收 YES**。固定在 `0.10.0` 的用户应升级 `0.10.1`，不应回改已发布产物。

### 8.2 `0.9.0`：今日隔离环境失败位置与历史记录不同（上游变化未验证）

- **今日实测（干净隔离缓存，Task 6 §10.3）**：`0.9.0` 退出码 1，失败于 `total_matching` 断言 `0 !== 1`（`0.9.0` 无拼多多别名，子串匹配命中 0 条）；`total_boards` 断言**不是**本次失败点。
- **历史时点记录**：首轮 `3992 !== 34` 是基线时点、**非隔离**条件下的历史输出；今天在隔离缓存的干净环境下**未能复现**该数值。基线到今日之间自由数据面是否收窄，**未验证**；不得把 `3992` 当作今日稳定复现值。
- **结论**：`0.9.0` 仍被 smoke 正确拒收（退出 1），拒收结论成立；不成立的是首轮记录的具体失败数值与断言位置。

### 8.3 非阻断遗留（M-2 / M-4）

- **M-2**：`0.10.1` note 中 "brief capture" 搭配略生硬；纯文案观感，语义与回归测试覆盖保留，不为其发 `0.10.2`，非阻断。
- **M-4**：`prepareBrief` 复用已有简报仅在显式传入简报目录时发生；默认一次性临时根起始为空，不会泄漏调用方旧简报；已加注说明，非阻断。

## 9. 已知限制 / 未验证项

1. **真实浏览器 / 物理设备布局未验证**：本轮只有非视觉 `curl`、Node 取数与静态 DOM / CSS 断言；窄屏导航、表格横滚、按钮触控、字号换行等真机表现未在浏览器中观察。
2. **真实剪贴板权限 / Range / Selection 未验证**：Copy 回退路径在 DOM fake 测试中通过；真实浏览器 `navigator.clipboard` 权限拒绝、`getSelection()` / `Range` 行为、手动选中与系统复制未实测。
3. **读屏与键盘可访问性未验证**：`aria-pressed`、`role="status"`、`aria-live`、表格 region 等为静态结构断言；未在屏幕阅读器或纯键盘下走查焦点顺序与播报。
4. **实际用户转化 / 留存 / 点击反馈未验证**：站点无 analytics，无访客量、停留、复制点击、安装转化等任何行为数据；本报告不编造转化率、留存率或用户好评。
5. **`0.10.0` 残留偏差未消除**：见 §8.1；该版本验收不通过属已知事实，仅靠升级 `0.10.1` 规避。
6. **`0.9.0` 数据面变化未验证**：见 §8.2；上游目录今日规模与基线时点的差异没有被复核。
7. **双形态信封检测为启发式**：`normalizeBrief` 同时接受 `{ok,data}` 包裹夹具与线上扁平 `{generated_at,boards}`；若未来扁平载荷新增 `data` 字段，检测规则需复核（Task 3 遗留 minor）。
8. **客户端特定配置未逐一验证**：Claude Code / Cursor / Claude Desktop / Cline 等专用命令或配置位置，仅在有官方最新文档或本机 CLI 证据时写入；未验证的客户端保留通用 JSON，不编造专用命令。

## 10. 边界与未触碰项

- 本验收提交只暂存 / 提交 `docs/reports/README.md` 与本报告；未改生产代码、测试、版本号、tag、站点文件；未重新部署 Pages / Worker；未发 npm / MCP Registry；未改 R2 / KV。
- 受保护文件 `海外用户体验报告-2026-12-03.md`：全程未读取正文、未修改、未移动、未跟踪、未上传；收尾仅 `stat` / `sha256`。验收时 SHA-256：`76667a28de154742ea24ec2b4b7d9fd54cf5c1ec26af0bbea2baf95ddc6bc629`（15 849 字节，与基线一致）。
- 未纳入提交：SDD 本地过程报告（`.superpowers/sdd/...`）、`/tmp` 验收日志、`node_modules` 与运行缓存。

## 11. 规格与计划链接

- 实施计划：[`../archive/superpowers/plans/2026-12-04-hotlens-trustworthy-first-run.md`](../archive/superpowers/plans/2026-12-04-hotlens-trustworthy-first-run.md)
- 设计规格：[`../archive/superpowers/specs/2026-12-04-hotlens-trustworthy-first-run-design.md`](../archive/superpowers/specs/2026-12-04-hotlens-trustworthy-first-run-design.md)
- Task 6 过程报告（含 §9–10 hotfix 与三轮 smoke 实测）：`../../.superpowers/sdd/2026-12-04-hotlens-trustworthy-first-run/task-6-report.md`（本地过程留档，不对外发布）
