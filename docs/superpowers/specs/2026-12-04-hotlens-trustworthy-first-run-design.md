# HotLens 可信首访与文档归档设计

日期：2026-12-04

状态：方案 A 已获方向批准，等待书面规格复核

基线：`e8b89bc`、npm `0.9.0`、Worker/R2 线上架构保持不变

## 1. 目标与边界

本阶段只解决两个用户路径上的信任与首用问题，并整理项目文档：

1. 英文开发者从发现 HotLens 到 MCP 首次成功调用，不被错误目录、含糊配置或夸大英文覆盖阻断。
2. 普通访客无需安装即可读到真实英文简报，并能识别生成时间、来源和异常状态。
3. 项目文档能区分持续维护的事实、时点验收报告、历史决策和设计规格。

不做：全量英文翻译、完整热榜看板、账号/订阅/预警、视觉重做、Worker/R2 数据链路调整、新分析追踪、新模型调用。用户的《海外用户体验报告-2026-12-03.md》不修改、不移动、不纳入 Git。

## 2. 已确认证据

### 2.1 MCP

- 在普通用户目录运行 `npx -y hotlens-mcp@0.9.0` 可完成初始化，五个工具齐全；本次初始化约 6.1 秒。在同名源码仓库内启动失败不作为普通用户故障。
- `list_boards` 实际返回 3,992 个上游目录条目，而产品公开承诺是 34 个稳定可读榜。
- 拼多多目录有 18 个同名条目；第一条可读，第二条“今日爆单榜”和最后一条“箱包热销榜”在 `list_hot_topics(board=...)` 中均返回 404。
- 根因已定位：`src/sources/catalog.ts` 只有 HotLens `/v1/catalogue` 返回超过 100 条才接受该目录；当前稳定目录为 34 条，因此回退到上游 `/nodes`。旧目录还可被磁盘缓存七天。
- `list_hot_topics({category:"news",lang:"en",limit:8})` 本次返回 24 条，带英文标题的条目为 0。英文来自晨报精确匹配，不等于 34 榜默认全英文。

### 2.2 官网

- 首屏复制 `npx -y hotlens-mcp`，但没有 MCP 客户端配置；运行 stdio 服务器不等于已接入 Agent。
- 页面没有真实数据请求，主要价值示例是标注过的 illustrative output。
- `list_boards` 区域仍有 “needs an aggregator key” 残留；简报区写 5 个平台，当前真实 `/brief` 为 4 个平台。
- `/brief` 返回 `Access-Control-Allow-Origin: *`，可直接由 Pages 前端读取，无需修改 Worker。
- 次要说明与页脚颜色对比度分别为 3.15:1、3.35:1，低于普通文字 4.5:1；移动端隐藏全部导航，四列表格缺少明确的窄屏浏览机制。
- 真实浏览器与真机布局未验证；静态 CSS 检查不得冒充实机结果。

### 2.3 文档

- `docs/` 已有 7 篇持续维护文档和 `archive/` 下 5 篇历史文档，分类基本成立。
- 根目录另有两份时点报告：项目接手评审与技术说明书、R2 迁移验收报告。它们不应继续冒充当前事实入口，也不应删除。

## 3. 设计一：可信的 MCP 目录

### 3.1 唯一目录事实源

公开 MCP 的 `list_boards` 与 `list_hot_topics(board)` 使用 HotLens 自己发布的 34 榜目录，不再通过上游 `/nodes` 扩充到不可保证可读的目录。

规则：

1. 无 Key 的公开路径请求 `https://api.hotlens.ai/v1/catalogue`；任何非空、结构合法的数组都是权威结果，删除 `> 100` 守卫。
2. 目录请求失败时，只能读取明确标记为 HotLens  curated catalogue 的有效缓存；旧的 3,992 榜缓存不具兼容性，必须失效，不能按七天 TTL 继续使用。
3. 网络失败且无有效 curated 缓存时，返回明确错误；不得用上游 3,992 榜替代，也不得把失败伪装为空目录。
4. 缓存增加 schema/source 标识，测试使用独立临时路径，避免污染用户真实 `~/.hotlens/boards.json`。
5. 不恢复或重新文档化 `HOTLENS_TOPHUB_KEY`。公开工具不为长尾目录重新引入付费上游路径。

### 3.2 对外契约

- `list_boards` 的 `total_boards` 为 34；分类过滤只暴露当前 9 个垂类：`news`、`tech`、`ent`、`community`、`shopping`、`finance`、`government`、`newspaper`、`general`。
- 查询仍支持名称、展示名、域名和 hashid；`query:"pinduoduo"` 只返回当前可读的拼多多榜，不再返回 18 个上游变体。
- 返回 `catalogue_source`，能区分 live 与 cache；说明文案只承诺这 34 榜，不再声称“约四千个”或“目录内所有榜均由快照提供”。
- `list_hot_topics(board)` 只解析同一 curated 目录中的榜。已知直接平台路径及 category 路径不变。
- 这是目录行为修正，发布说明必须明确：上游长尾目录不再是公开 MCP 的发现范围。

## 4. 设计二：首次接入与英文预期

### 4.1 接入配置

官网和 README 均提供完整的 stdio 配置，而不是只有启动命令：

```json
{
  "mcpServers": {
    "hotlens": {
      "command": "npx",
      "args": ["-y", "hotlens-mcp"]
    }
  }
}
```

- 明示要求 Node.js 18 或更高版本。
- Claude Code、Cursor、Claude Desktop、Cline 的客户端特定命令或配置位置，只有经对应官方最新文档或本机 CLI 验证后才写入；未验证的客户端不编造专用命令，保留通用 JSON。
- “无限制”统一改成准确的 “No account, no API key, no per-user quota”，不承诺底层基础设施没有限额。
- 第一条提示词只走免 Key 可成功路径：

> Use HotLens to list the top 5 current Weibo topics. Keep the original Chinese titles and include source links and fetched_at.

BYOK 是第二步增强，不作为首次成功的前置条件。

### 4.2 英文边界

README、npm description、MCP Registry description、官网 meta/正文和工具描述统一表达：

> 34 Chinese boards, a free English daily brief, and optional BYOK explanations.

不得再把 “34 boards in English” 理解为 34 榜所有条目默认带英文。`lang:"en"` 的说明继续保留“仅晨报精确匹配；未命中不是失败”。

## 5. 设计三：官网真实简报与双 CTA

### 5.1 信息结构

保留当前深色视觉与页面骨架，不重做品牌：

1. Hero 保留核心定位，但改成双 CTA：`Read today's brief`、`Add to your agent`。
2. 首屏不再把单独 `npx -y hotlens-mcp` 包装成完整安装步骤；完整配置集中在 Install 区域。
3. Brief 区域置于工具清单之前，成为无需安装的价值证明。
4. 原 illustrative 对比例只用于解释 `explain_topic` 的工作方式，继续明确标注，不能替代真实简报。

### 5.2 Live Brief 组件

组件只调用一次 `GET https://api.hotlens.ai/brief`，不写数据、不调用模型、不增加 tophub 请求。

- 从响应动态读取平台，不硬编码 4 或 5；默认选第一个平台。
- 每个平台用普通按钮切换，并通过 `aria-pressed` 表示状态；每屏展示该平台前 5 条，提供原始 JSON 链接以读取完整简报。
- 每条展示 `title_en`、一句 `gloss`、来源链接；缺少字段的条目跳过，不用空标题占位。
- 展示实际 `generated_at` 和 “AI-generated English context; verify the source”。
- 加载时显示可访问的状态文本；请求失败显示错误、`Retry` 和原始 API 链接，不插入 illustrative 数据。
- 简报超过 36 小时显示 `This brief may be stale`，仍保留内容和真实时间，不伪装成刚刚更新。
- 响应为空或平台为空时显示明确空态与重试，不渲染空白组件。
- JavaScript 不可用时，至少保留直接读取 `/brief` 的链接。
- 浏览器利用现有 HTTP 缓存；本轮不加 Service Worker、本地数据库或额外遥测。

### 5.3 移动端与无障碍

- 窄屏保留 `Brief` 和 `Install` 两个关键导航入口，不再全部隐藏。
- 榜单表放入可横向滚动、可键盘聚焦并有名称的区域；不强行把四列压缩成不可读的小字。
- 有信息价值的说明和页脚文字达到至少 4.5:1；说明文字不小于 12px。
- Copy 按钮成功、失败均有可读反馈；剪贴板不可用或拒绝时允许用户选择文本，不只修改按钮颜色。
- 所有新增状态使用文本，不仅依赖颜色。

## 6. 设计四：文档信息架构

采用轻量整理，不重排已经成立的 7 篇当前文档与 5 篇历史文档。

```text
docs/
  README.md                         # 总入口与维护规则
  04 / 06 / 07 / 08 / 09 / 10 / 13  # 持续维护的当前事实
  archive/                          # 历史决策，不再更新
  reports/
    README.md                       # 时点报告索引与口径
    HotLens-项目接手评审与技术说明书-2026-12-03.md
    HotLens-R2迁移验收报告-2026-12-03.md
    HotLens-双路径UX优化验收-2026-12-04.md  # 实施验证后生成
  superpowers/specs/                # 已确认方向的设计规格
```

规则：

- 两份根目录报告用 `git mv` 移入 `docs/reports/`，文件名保持不变；同步修正仓库内引用。
- 时点报告记录当时证据，不承担当前事实入口；当前事实与报告冲突时，以持续维护文档和最新实测为准。
- `docs/README.md` 增加 `reports/` 与 `superpowers/specs/` 的用途，不改变现有当前/归档判断规则。
- 最终 UX 验收报告区分直接证据与未验证项，不修改前一日用户报告。
- 不删除原始资料，不创建重复副本，不上传这些本地项目文档到云盘。

## 7. 测试与验收

### 7.1 MCP

新增或调整回归测试，先证明旧行为会失败，再实施修复：

- 34 条 HotLens 目录会被接受，不因小于 100 而回退上游。
- 旧 3,992 榜缓存失效；curated 缓存可离线使用；网络失败不会换成上游目录。
- `list_boards` 返回 34 榜、9 垂类；拼多多查询只剩当前可读条目。
- 从 `list_boards` 取到的拼多多 hashid 能进入 `list_hot_topics(board)`；旧的两个 404 条目不再出现在发现结果。
- 工具描述、schema 与 README 的分类口径一致。

完整验证：`npm test`、`npm run build`、`npm run typecheck:worker`、`npm run check:registry`、`npm run check:boards`、`npm run gen:boards -- --check`、`npm run selfcheck`。

发布后在普通临时目录全新安装，确认五个工具、34 目录、拼多多发现与首次调用，以及 `lang:"en"` 的诚实说明。

### 7.2 官网

- 用固定响应测试正常、空数据、HTTP 错误、网络错误、超时、过期简报、缺字段和重试。
- 断言平台数量来自响应，前 5 条可渲染，源链接与时间存在，失败时不出现 illustrative 数据。
- 静态检查双 CTA、完整 MCP JSON、Node 版本、英文边界、移动导航、表格滚动区域、按钮反馈与关键对比度。
- 部署后用非视觉请求确认 Pages 返回新版本、资源状态正常、API CORS 未变化。
- 当前未配置 Ego 浏览器；除非实施时有可用浏览器，否则真实浏览器/真机布局继续标记“未验证”，不得写成已通过。

### 7.3 文档与变更边界

- 检查仓库内相对 Markdown 链接与报告引用。
- 确认只有两份指定根目录报告被移动，历史文件可由 Git 追踪。
- 确认《海外用户体验报告》内容和未跟踪状态均未改变。
- 检查最终 Git diff，不夹带凭证、运行缓存、Worker/R2 变更或无关重构。

## 8. 发布顺序

1. 单独修复 MCP curated catalogue 与缓存，完成 TDD 和完整回归。
2. 修改官网、README、工具描述和 package/Registry 文案，完成站点状态测试。
3. 整理文档并写最终 UX 验收报告。
4. 分开提交目录修复、首访体验、文档整理，保持可回滚性。
5. 部署 Pages；不部署 Worker。
6. MCP 以 `0.10.0` 发布，因为公开目录范围发生可见变化；通过现有 tag → GitHub Actions → Trusted Publishing/OIDC 流程同步 npm 与 MCP Registry。
7. 从 npm 全新安装做发布后 smoke，记录任何未验证项。

## 9. 二阶与三阶影响

- 默认 34 榜会改变长尾用户行为，需要发布说明与清晰错误，后续若有真实需求再设计显式 upstream scope。
- Live Brief 增加 `/brief` 读取，但不增加 tophub 调用；KV 读取额度仍需随流量观察。
- 公开模型生成内容会放大错误的影响，因此来源、生成时间、AI 提示和 stale 状态是长期契约。
- 移动根目录报告会影响旧 GitHub 深链，内部引用必须同步更新，外部旧链接不保证继续有效。
- 新组件增加前端状态测试与文档索引维护成本，但不增加新的线上数据管道。

## 10. 可推翻本设计的反例与替代方案

1. 若证明用户高度依赖 3,992 个长尾目录，则保留上游目录，改做显式 `curated / upstream` 范围与可用性标注；当前没有这部分使用数据，未验证。
2. 若简报经常超过一天未更新，则弱化 daily 承诺并优先修复发布调度，不用视觉设计掩盖陈旧。
3. 若实际访客几乎全是纯开发者，则首屏优先完整客户端配置，Live Brief 保持第二 CTA，不强迫先阅读。

方案结论：**存活**。在上述边界内，它能以较小改动修复已实测的首访断点；全量英文、完整看板和长尾目录商业化不属于本轮。

## 11. 举一反三

HotLens 本轮先修“真实内容 + 正确预期 + 第一次成功”。同一原则可复用于 GTA 6 资讯站与中国文化科普站：先让首访者看到真实、可读、可核验的内容，再扩展功能或视觉包装。
