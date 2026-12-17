# HotLens 独立 `/boards` 浏览页设计

日期：2026-12-04

状态：方案 B（独立 `/boards`）已获方向批准，等待书面规格复核

基线：`main` `b61e2b1`、npm `0.10.1`；本规格只覆盖 Pages 浏览体验与既有快照的可选字段扩展，不改变 `#brief` 的阅读层级，不改变账号、点赞、评论或社交后端边界。

## 1. 目标与硬边界

### 1.1 目标

1. 在独立 `/boards` 页面提供真实榜单的分类/平台切换、当前板搜索、展开、复制或系统分享、浏览器本地收藏和每次 12 条的 Load more。
2. 用真实缩略图、排名、发布时间、采集时间、互动信息和视频时长改善信息层级；不同榜单按类型展示不同字段。
3. 首页 `#brief` 保留现有英文简报、平台切换、生成时间、AI 提示、stale 规则、原始 JSON 链接和阅读层级，只增加明显的 `/boards` 入口。
4. 保留所有原始平台名和原始内容链接；页面控件与状态文案使用英文，原始条目标题不自动翻译。UI 只出现 HotLens、垂类、原始平台名和中性新鲜度信息，不出现聚合服务品牌、内部来源枚举、采集目标或内部管线。

### 1.2 不做

- 不做登录、跨设备同步、点赞、评论、关注、通知或账号后端。
- 不做服务端全站搜索、无限滚动、自动翻译、全局热度排序或跨平台互动比较。
- 不生成封面、估算互动数、补零时长、编造发布时间或用参考站数据填充 HotLens。
- 不为抖音/B站新增未经字段验证的抓取请求，不引入图片代理、第三方分享 SDK、分析追踪或新模型调用。
- 不改变 `/brief` 响应契约，不删除既有 API 字段，不改变 Worker/R2 数据链路。
- 不修改、移动、跟踪或上传用户保护的 `海外用户体验报告-2026-12-03.md`。

## 2. 已确认的数据证据

### 2.1 小红书

当前自建采集目标的 SSR 负载已有：

- `imageSrc`：缩略图来源；完整可访问 CDN URL 仍需通过本规格 §4.1 的数据门。
- `extraInfo.icon_counts.like/star/comment/view`：点赞、收藏、评论和阅读的原始格式化字符串。
- `extraInfo.publish_timestamp`：Unix 秒级内容发布时间。
- `extraInfo.image_overlays[].text` 与 `isVideo`：视频时长及其媒体类型依据。

现有采集脚本只保留标题、原始链接和一个混入 `extra` 的数字；公开快照当前没有缩略图、独立互动、发布时间和时长。这是“原始可得但尚未采集解析”，不是 Worker 已拿到后丢弃。

### 2.2 抖音与 B站

- 抖音公开快照当前 20/20 条有真实 `thumbnail`，`extra` 为播放文本，`description` 可含作者。
- B站公开快照当前 100/100 条有真实 `thumbnail`，`extra` 为播放文本。
- 两者均无公开 `duration`、结构化互动拆分或内容发布时间。
- 抖音上游推送是否携带这些字段未验证；B站原始接口本轮受风控，字段可得性未验证。实施不得把参考站能力当成 HotLens 数据能力。

### 2.3 通用语义

- `extra` 在不同榜单可表示播放、阅读、价格销量、作者时间、评分或标签，不能视为统一热度。
- `published_at` 是内容发布时间；`source_fetched_at` 是 HotLens 采集时间。两者必须分别标为 Published 与 Captured。
- 第三方签名图片和内容链接可能过期；本规格不承诺永久可访问。
- 本轮未发现“已采集但被 Worker 序列化丢弃”的字段；Worker 与 MCP 的现有条目结构可透传新增可选字段。

## 3. 页面与信息架构

### 3.1 路由与首页入口

- 新增 `site/boards.html`。Cloudflare Pages 官方 Serving Pages 文档（2026-11-27 更新，本次核对时点 2026-12-04）说明 `/contact.html` 会重定向到 `/contact`，因此目标公开 URL 固定为 `https://hotlens.ai/boards`。
- 首页主导航增加 `Browse boards`；`#brief` 内增加一个明显但不改变现有阅读顺序的次级入口。
- `site/brief.js`、`#brief-app` 和现有 Brief 数据处理不修改。
- `site/sitemap.xml` 增加 `/boards`；`robots.txt` 维持现有允许抓取策略。

### 3.2 `/boards` 首屏

1. 页面标题 `Browse boards`、一句真实数据边界说明和返回 `Daily English brief` 链接。
2. 分类 chips、平台 chips、当前板搜索框和 Favorites 筛选。
3. 当前平台标题、原始平台域名、Published/Captured 时间语义、新鲜度状态和条目总数。
4. 条目卡片或文本列表、状态 live region、每次 12 条的 Load more。
5. 页脚提供当前公开快照 API 链接和返回 Brief 链接；不提供聚合服务或内部采集链接。

默认分类为 `ent` 以展示真实媒体能力；若该分类不可用，使用清单中的第一个可用分类。默认平台为分类内第一个有可用快照的榜，不硬编码小红书。

## 4. 数据契约与采集扩展

### 4.1 实施前数据门

小红书缩略图子任务开始前必须完成只读验证：

1. 从当前 SSR 至少选取一个视频样本和一个图文样本（若当前存在），按真实响应中的来源关系解析 `imageSrc` 的完整 URL。
2. 最终 URL 必须为 HTTPS；GET 返回成功且 `Content-Type` 为 `image/*`，不得返回 HTML 登录页或错误页。
3. 记录 CDN host 用于 §8 的 CSP allowlist；不得用 `https:` 通配代替验证。
4. 若验证失败，不启动小红书图片采集，其他已验证字段仍可独立实施；UI 保持无图降级。不得根据参考页图片反推或手写 CDN origin。

抖音/B站的现有缩略图 host 也必须在实施时重新从真实响应提取并验证；本规格不固定易变的签名参数。

### 4.2 条目字段映射

现有 `rank/title/url/extra/description/thumbnail` 保持原名与语义。新增字段全部为可选，缺失时不下发：

| 公开字段 | 来源与规则 | UI 降级 |
|---|---|---|
| `published_at?: string` | 小红书 `publish_timestamp` 转 ISO；无效或缺失则省略 | 不显示 Published，仅显示 Captured |
| `duration_sec?: number` | 仅 `isVideo=true` 且 overlay 为有效 `mm:ss` 或 `hh:mm:ss` 时转换；必须大于 0 | 不显示时长角标，绝不补 `0` |
| `interactions.views?: string` | `icon_counts.view` 原始格式化字符串 | 省略该项 |
| `interactions.likes?: string` | `icon_counts.like` 原始格式化字符串 | 省略该项 |
| `interactions.saves?: string` | `icon_counts.star` 原始格式化字符串 | 省略该项 |
| `interactions.comments?: string` | `icon_counts.comment` 原始格式化字符串 | 省略该项 |
| `thumbnail?: string` | 沿用现有字段；小红书写入通过 §4.1 的完整 HTTPS URL | 显示无图卡片，不生成封面 |

第一版互动只保留原始字符串，不归一化为数值，不用于排序或跨平台比较。`extra` 为兼容现有消费者继续保留，即使同一浏览数同时进入 `interactions.views` 也不得删除旧字段。

抖音/B站只使用当前真实 `thumbnail/extra/description`；没有 `duration_sec` 就不显示时长，没有互动字段就不渲染互动图标。

### 4.3 排名规则

- 有原始 `rank` 时直接使用。
- 对展示元数据明确标记为 `ranked=true` 的有序榜，可按数组顺序生成 HotLens 展示序号；它是列表位置，不冒充平台原生 rank。
- 报纸、最新文章等非排名榜设置 `ranked=false`，不显示序号。

### 4.4 展示类型

`display_kind` 是展示元数据，不进入公共快照 API。允许值：

- `video`：媒体卡片、真实封面、播放文本；有时长才显示角标。
- `social`：媒体/图文混合卡片，按真实字段显示互动。
- `commerce`：价格、销量或原始 `extra`，不显示社交互动。
- `news`：标题、摘要和来源时间为主的文本卡。
- `publication`：报纸、读书、电影等出版物的紧凑列表。
- `general`：仅渲染实际存在的通用字段。

### 4.5 API 向后兼容

- 不新增必需字段，不重命名或删除现有字段，不改变 `/brief`。
- Worker `RawItem` 与生成的 MCP `SnapshotItem` 只增加 §4.2 的可选字段；现有运行时透传行为不变。
- 不新增搜索或分页端点。`/boards` 使用静态生成的公开榜单清单和既有 `GET /v1/snapshot/:category`。
- 不为本设计新增付费上游调用。小红书只扩展同一次现有页面采集的解析。

## 5. 统一榜单清单

不新增第二份手工榜单清单：

- `registry/boards.json` 继续作为 hashid、原始名称、domain、category/groups 的事实源。
- `scripts/boards-meta.json` 继续作为英文显示名和垂类显示名的事实源；新增按 hashid 的 `presentation` 映射，保存 `display_kind` 与 `ranked`，不把现有字符串标签改成不兼容结构。
- `scripts/gen-boards.mjs` 从上述两处生成 `site/boards-manifest.json`，同时继续维护首页/README 的现有静态榜表。
- `scripts/sync-registry.mjs` 继续生成 Worker/MCP 的注册镜像及可选条目类型；生成文件不手改。

公开 manifest 只含：

```text
schema_version
categories[].id / label
boards[].hashid / label / name / domain / categories / display_kind / ranked
```

manifest 不得包含内部 `source`、采集目标、账号标识、内部路径、freshness 运维阈值或管线配置。前端按 hashid 将 manifest 与快照关联；无法关联的板不渲染并在开发测试中报错。

## 6. 桌面与移动布局

### 6.1 桌面

- 内容最大宽度约 1200px；分类为第一行，平台为第二行，搜索与 Favorites 位于同一控制区。
- `video`/`social` 使用三列媒体卡，中等桌面两列；`news`/`publication` 使用紧凑文本列表，避免为统一视觉强塞图片。
- 媒体卡使用固定 16:9 图片区域：左上为排名，右下仅放真实时长；标题最多两行。
- 标题下显示原始平台、Published（存在时）、Captured 和中性新鲜度；互动位于操作区上方。
- 操作区为 Expand、Share/Copy、Save；只有存在 `description` 时才显示 Expand。
- 初始 12 条，每次 Load more 追加 12 条；不使用无限滚动。

### 6.2 移动

- 单列卡片；媒体卡使用约 112×84 左缩略图，无图时使用紧凑文本行。
- 分类与平台 chips 可横向滚动；搜索框独占一行；操作区允许换行。
- 所有触控目标至少 44px，正文与次要文字对比度至少 4.5:1。
- 简介就地展开，不使用遮挡内容的底部抽屉；图片失败不保留空白框。

## 7. 交互与状态机

### 7.1 分类、平台与搜索

- 分类切换发起新快照请求并中止旧请求；平台切换复用当前分类数据。
- 分类、平台或搜索变化时，可见数量重置为 12。
- 搜索只过滤当前已获取板的标题、简介和平台名，大小写不敏感；文案为 `Search this board`，不得暗示全站或服务端搜索。
- 分类与平台写入当前 URL query 以便刷新恢复；搜索词不强制持久化，不进入分享内容。

### 7.2 展开、分享与复制

- Expand 使用按钮、`aria-expanded` 和 `aria-controls`；无简介时不显示。
- 条目分享优先调用 `navigator.share`，内容为原始标题和原始内容 URL。
- 用户主动取消系统分享（`AbortError`）时不自动复制；其他分享失败进入剪贴板复制。
- 剪贴板不可用时使用现有 Range/Selection 思路选中文本；再失败则展示手动复制链接。
- 成功、失败和降级均通过 `role=status`/`aria-live=polite` 播报，不依赖颜色或 toast 动画。

### 7.3 本地收藏

- localStorage key 固定为 `hotlens.boards.favorites.v1`，只保存公开条目的平台、标题、原始 URL、展示快照、`saved_at` 和原始 Captured 时间；不保存图片二进制或任何账号信息。
- Favorites 视图可跨分类读取本地保存快照，明确标注 `Saved on this browser` 和保存时间，不暗示跨设备同步或实时新鲜度。
- localStorage 读取、解析、写入和配额异常均捕获；失败时退化为当前会话内收藏并提示刷新后不保留。
- 提供清除本地收藏入口及明确确认；清除只影响当前浏览器。

### 7.4 Load more

- 每次从当前已获取且已过滤的数组追加 12 条，不发起伪装的服务端分页请求。
- 搜索同样先作用于完整已获取数组，再展示前 12 条结果。
- 全部显示后隐藏按钮并显示末尾状态；空结果不显示 Load more。

### 7.5 加载、空态、错误与 stale

- 加载时禁用相关筛选并显示真实骨架/状态文本，不填充示例条目。
- 空分类或空板显示明确空态、重试和原始 API 链接；无搜索结果显示清除搜索。
- 请求失败显示错误、Retry 和原始 API 链接；不得用上一分类数据冒充当前分类。
- 快照依据 `availability.status`、板级 `stale` 和真实 Captured 时间显示 fresh/stale/degraded；信息不足时显示 `Freshness unknown`，不默认 fresh。
- Brief 继续独立使用现有 36 小时规则，不能把该阈值套到各板自己的 freshness 规则。

### 7.6 图片失败与存储失败

- 图片懒加载、固定宽高比、`referrerpolicy="no-referrer"`，相邻已有标题时使用空 alt 避免重复播报。
- 图片加载错误后移除图片区域并渲染同一条目的无图卡片，标题与原始链接保持可点。
- 存储失败不能阻断浏览、搜索、展开、复制或分享。

## 8. 安全、隐私与原始 CDN 边界

- 所有动态 DOM 使用 `createElement`/`textContent`，不拼接 `innerHTML`。
- 内容链接与图片 URL 仅接受有效 HTTPS；无效、相对未解析或非图片响应不进入 DOM。
- `/boards` 使用独立外部 CSS/JS，CSP 可使用 `script-src 'self'`、`style-src 'self'`；搜索使用带 label 的 `input[type=search]`，不依赖表单提交。
- `connect-src` 继续只允许自身和 `https://api.hotlens.ai`，不增加第三方脚本、字体或分享 SDK。
- `img-src` 仅加入当前真实抖音/B站缩略图 host 和通过 §4.1 的小红书 CDN host，逐 host 列明，不使用 `https:` 通配。
- `/boards` 的 CSP 在 `site/_headers` 独立声明；首页与 Brief 的 CSP 不放宽。上线必须核对 `/boards` 最终响应头和 `/boards.html` 到 `/boards` 的重定向。
- UI 不显示内部 `source`、采集目标、delivery/ledger 字段或管线状态；公开响应中的内部字段只映射为中性 fresh/stale/degraded。
- 不引入 analytics；本地收藏仅存当前浏览器。原始 CDN 会看到访客图片请求，本设计以 no-referrer、host allowlist 和懒加载降低暴露，但不承诺匿名。

## 9. 文件边界

### 9.1 新增

- `site/boards.html`：独立页面外壳，不包含 Brief 逻辑。
- `site/boards.css`：独立布局与卡片样式。
- `site/js/boards.js`：入口与页面状态协调。
- `site/js/boards-api.js`：超时、中止、快照归一和安全 URL 校验。
- `site/js/boards-view.js`：筛选、卡片、展开和 Load more。
- `site/js/boards-storage.js`：版本化本地收藏及失败降级。
- `site/js/boards-share.js`：系统分享、复制、选中和手动链接降级。
- `site/boards-manifest.json`：由统一清单生成的公开展示元数据。
- `test/site-boards.test.mjs`、`test/boards-data.test.mjs`、`test/xhs-collection.test.mjs` 及真实公开样本 fixture。

### 9.2 修改

- `site/index.html`：只增加导航与 Brief 的 `/boards` 入口，不重排 Brief。
- `site/_headers`：增加 `/boards` 的独立 CSP 和已验证图片 host。
- `site/sitemap.xml`：增加 `/boards`。
- `scripts/boards-meta.json`：增加展示类型和 ranked 元数据。
- `scripts/gen-boards.mjs`：生成并校验公开 manifest。
- `scripts/sync-registry.mjs`：生成可选条目类型。
- `worker/src/index.ts`：只为 RawItem 增加可选类型，不改变路由和序列化行为。
- `ops/ego/` 现有自建采集脚本：只扩展小红书 item mapping，保留原 `extra` 和既有采集时间语义。
- `test/worker-contract.test.ts`、`test/data-contract.test.ts`、`test/public-experience.test.mjs`：增加兼容、真实字段和公开文案回归。

### 9.3 明确不改

- `site/brief.js`、Brief API、MCP 工具行为、Worker 路由、R2/KV 数据结构、账号或社交后端。
- 用户保护的根目录报告及其未跟踪状态。

## 10. 测试清单

### 10.1 采集与 API

- 真实公开 SSR fixture 验证图片、互动、发布时间、视频时长生成与图文时长省略；fixture 只用于测试，不进入线上 UI。
- 缺字段、空字符串、非法 URL、无效时间戳、非视频 overlay、畸形时长和 CDN 非图片响应均省略对应字段。
- 旧字段保持不变，可选字段缺失时不出现在 JSON；旧消费者 fixture 继续通过。
- Published 与 Captured 不互相赋值；解析新字段失败不影响其他条目和 last-good。
- 抖音/B站 fixture 没有时长时，公开响应与 UI 均不产生时长。

### 10.2 前端纯函数与 DOM

- manifest 不包含内部来源或采集目标；hashid 与注册表一一对应。
- 分类/平台切换、旧请求中止、搜索范围、ranked 序号、每次 12 条和末尾状态。
- 无简介不显示 Expand；空结果、空板、错误、stale、degraded 和 Freshness unknown。
- 系统分享、用户取消、分享失败、剪贴板拒绝、Range/Selection 与手动链接路径。
- localStorage 正常持久化、损坏 JSON、读取异常、写入异常、配额异常和清除确认。
- 图片 URL 白名单、加载失败、无图布局、空 alt 和原始链接保留。
- 全部动态文本通过 textContent；无聚合服务品牌或内部来源枚举进入公开 HTML/JS/manifest。

### 10.3 回归门

- 现有 103 项全量测试为基线；新增后全部通过，实际总数以最终测试输出为准，子集不重复加总。
- 现有 Brief、CSP、复制、公开文案、Worker contract、data contract、build、typecheck、registry/boards 生成检查和 release smoke 均不得倒退。

## 11. 上线验收

全部门槛必须实际通过，静态/Node 证据不能冒充真实浏览器证据：

1. `/boards.html` 按官方路由行为到 `/boards`，首页与 Brief 的 CSP 未放宽。
2. `#brief` 的英文标题、gloss、原始链接、生成时间、AI 提示、stale 和平台切换与上线前一致，仅多入口。
3. `/boards` 在 1440px 桌面与 390px 移动视口无横向溢出，按钮至少 44px，对比度至少 4.5:1。
4. 分类/平台、搜索、展开、每次 12 条、收藏刷新持久化和清除均按规格工作。
5. iOS/Android 系统分享、桌面复制、剪贴板拒绝与手动链接路径实测；分享链接指向原始内容。
6. localStorage 禁用、损坏和配额异常时页面仍可浏览；保存快照有明确本地与时间标记。
7. 键盘 Tab/Enter/Space、focus-visible、aria-expanded/pressed、live region 和读屏走查通过。
8. 慢网、离线、503、空分类、空板、无搜索结果、stale、图片过期/拒绝热链均有明确降级。
9. 小红书只展示采集后真实存在的字段；抖音/B站缺时长不显示；任何无图条目不出现生成封面。
10. 页面、manifest 和公开 UI 不出现聚合服务品牌或内部管线；原始平台名和原始内容链接完整保留。

## 12. 发布与回滚

### 12.1 推荐发布顺序

1. 先完成 §4.1 数据门；图片门失败时仅排除小红书图片子任务。
2. 在隔离 fixture 完成采集/API/前端测试，不先写生产快照。
3. 新采集字段通过一次真实采集验证后，核对公开 API 的可选字段与旧字段兼容。
4. 部署 Pages，验收 `/boards` 和首页 Brief；Worker 路由与数据链路无需为本设计单独改变。
5. 若真实字段未就绪，`/boards` 必须按缺失降级，不得用测试 fixture 上线。

### 12.2 回滚

- Pages 回滚到上一部署即可移除 `/boards`、首页入口和新 CSP，不影响既有 Brief。
- 采集字段异常时恢复上一版采集解析并保留既有 last-good；不删除历史快照、不清空 R2/KV、不做数据迁移。
- 新增可选字段可留在快照中供旧消费者忽略；若证明影响消费者，停止新字段写入即可，公共旧字段无需回滚。
- localStorage 只存在用户浏览器，服务端回滚不远程清除；新版本提供用户主动清除入口。

## 13. 二阶与三阶影响

1. **入口发现**：独立页保护 Brief，但若导航和 sitemap 不完整会造成 `/boards` 低发现率，后续需要以真实使用证据决定是否增加首页预览。
2. **采集维护**：小红书结构化解析增加源页面改版敏感性，字段失效应单项降级，长期需维护真实 fixture 和解析告警。
3. **图片隐私与成本**：原始 CDN 直连会带来第三方请求和签名过期，未来若改代理则增加带宽、缓存、条款与失效治理成本。
4. **本地数据预期**：本地收藏会引发跨设备同步和过期内容预期，长期需要清晰文案、版本迁移和用户主动清除能力。
5. **双页面维护**：Brief 与 Browse 的语言、时间和新鲜度语义不同，测试与文档成本增加，但故障隔离避免了丰富浏览拖垮英文首访。

## 14. 三个可推翻本方案的反例与替代

1. **若 `/boards` 独立后没有改善原入口体验，或用户仍无法发现丰富浏览**：改回在 `#brief` 嵌入精简媒体预览并链接完整页，而不是继续增加独立页功能；目前转化和发现率未测量。
2. **若原始 CDN 图片大量失效，或隐私/条款审查不允许直连**：先回退文本优先卡片；确有图片必要时另行评估有来源保留、缓存期限和访问控制的图片代理，不生成替代封面。
3. **若真实需求变为跨设备收藏、全站搜索、服务端分页或社交互动**：独立静态页的边界不再成立，应另起服务端 Feed/账号设计；不得用 localStorage、客户端过滤或虚假分页冒充这些能力。

## 15. 批准门与后续

本规格等待用户书面复核。只有用户明确确认本规格后，才进入 `writing-plans`；规格确认前不修改业务代码、不运行采集写路径、不部署。

参考：Cloudflare Pages Serving Pages，路由匹配与扩展名省略行为，https://developers.cloudflare.com/pages/configuration/serving-pages/ （本次核对时点 2026-12-04）。
