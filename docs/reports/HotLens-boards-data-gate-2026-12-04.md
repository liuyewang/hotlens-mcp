# HotLens 独立榜单 — 小红书 SSR 解析与真实图片 CDN 数据门（Task 1）

- 日期：2026-12-04（本地时间 CST，UTC+8）
- 分支：`main`（按计划直接在 main 工作并提交，未开分支/worktree）
- 范围：仅本任务文件；未改业务线上配置、未部署、未发布 npm；无 R2/KV 上传；未读取或改动 `海外用户体验报告-2026-12-03.md`。

## 1. 实现内容

- `extractXhsItems(html: string): Array<object>`：解码 `self.__next_f.push([1,...])` 字符串字面量，在解码文本中按 `"items":[` 定位，用字符串/转义感知的平衡括号扫描切出完整 JSON 数组；仅保留每个元素同时具备 `itemKey` 与 `href` 的数组。
- `resolveXhsImageUrl(imageSrc: unknown, baseUrl: string): string | undefined`：仅返回完整 HTTPS、且不含 username/password 的候选 URL；相对路径按 `baseUrl` 解析；HTTP、`javascript:`、空值、非法 URL 一律返回 `undefined`。
- Task 2 消费上述两个函数；本任务不启用任何线上图片渲染代码。

## 2. 产出文件

| 文件 | 动作 |
| --- | --- |
| `ops/lib/xhs-item.mjs` | 新建：RSC 数组提取 + 安全 URL 解析 |
| `test/xhs-collection.test.mjs` | 新建：两个行为测试（转义 RSC chunk 提取；仅完整 HTTPS 候选） |
| `test/fixtures/xhs-items.json` | 新建：video / non-video 两条合法基线样本（Task 2 追加畸形样本时不改这两行） |
| `docs/reports/HotLens-boards-data-gate-2026-12-04.md` | 新建：本报告 |

## 3. RED（先写失败测试，确认预期失败）

命令：

```bash
node --import tsx --test test/xhs-collection.test.mjs
```

结果：失败，符合预期的缺失模块 RED。关键输出：

```
#   code: 'ERR_MODULE_NOT_FOUND',
#   url: 'file:///.../ops/lib/xhs-item.mjs'
not ok 1 - test/xhs-collection.test.mjs
# tests 1
# pass 0
# fail 1
```

失败原因是被测模块尚不存在（特性缺失），不是笔误或断言写错。

## 4. GREEN（最小实现后通过）

命令：

```bash
node --import tsx --test test/xhs-collection.test.mjs
```

结果：

```
ok 1 - extracts only Xiaohongshu item arrays from escaped RSC chunks
ok 2 - resolves only complete HTTPS image candidates
# tests 2
# pass 2
# fail 0
```

全量回归：`npm test` → `# tests 105 / # pass 105 / # fail 0`。

### 实现过程中的根因修复（与简报参考代码的偏差）

简报参考的平衡扫描在切出第一个数组后，把闭括号下标赋给 `marker`，再用 `marker + 9` 作为下次搜索起点；该偏移量相对闭括号位置过大，会跳过紧邻的下一个 `"items":[` 标记，导致第二个及之后的数组漏提取（复现：解码文本含两个 items 数组时只解析出第一个）。

修复：记录数组闭括号下标 `end`，下一次 `indexOf('"items":[', end + 1)` 从闭括号后一位继续；扫描的字符串/转义状态机保持不变。修复后两个测试通过，未放宽任何断言。

## 5. 真实数据门（只读，启用图片代码之前执行）

### 5.1 取数

- 目标 URL（来自 `ops/ego/rebang-targets.json`，`key === "xiaohongshu"`）：`https://rebang.today/ent?tab=xiaohongshu`
- 临时目录：`mktemp -d "${TMPDIR:-/tmp}/hotlens-xhs-gate.XXXXXX"`；未写快照、未上传。
- 首次 curl 45s 超时（exit 28，收到 113,797 字节，静态外壳，无 RSC chunk）；重试一次 45s 超时（exit 28，收到 753,592 字节，含 1 个 `__next_f.push`）。以下门证据基于本轮真实抓取到的 HTML。

### 5.2 门脚本结果

- 检查时间（UTC）：`2026-12-04T13:56:17.407Z`
- 提取样本数：20（video 18，non-video 2）
- 入选检查：1 条 video + 1 条 non-video（满足 video/non-video 双覆盖；共检查 2 个 URL）
- 全部 20 条 `imageSrc` 均为相对路径（无绝对 HTTP(S) 源）；候选 URL 由相对路径解析到目标源站 `rebang.today` 名下。

| # | 类型 | 候选 / 最终主机 | HTTP 状态 | Content-Type | 判定 |
| --- | --- | --- | --- | --- | --- |
| 1 | video | 候选 `https://rebang.today/media/v2/2026/12/image/e9/e9d0901107c68b490a824f30f978fc8b42b67917bbc6189c87578ad138879ea2.webp`；最终主机 `rebang.today` | 404 | `text/html; charset=utf-8` | 不通过（非 `image/*`，HTML 错误/登录响应） |
| 2 | non-video | 候选 `https://rebang.today/media/v2/2026/12/image/8e/8e0fc9a04d02a8e2e166e1d00637d1d06198a8614e9a95a3ddfb57ac3bacfbf8.webp`；最终主机 `rebang.today` | 404 | `text/html; charset=utf-8` | 不通过（非 `image/*`，HTML 错误/登录响应） |

- 门判定：`pass = false`（不足 2 个通过样本；两条均返回 404 HTML）。
- 未通过的候选主机：无（通过集合为空）。
- 未从参考站点外观推断任何 CDN 基址；未伪造图片数据。

### 5.3 门结论（由真实门输出直接生成，未替换为示例主机）

```
IMAGE_ENABLED=false
IMAGE_HOSTS=[]
```

## 6. 自审

- [x] TDD：先写测试并观察到 `ERR_MODULE_NOT_FOUND` 预期失败，再实现；未先写生产代码。
- [x] 测试断言为手写字面量，不镜像被测逻辑；覆盖提取（含无关 items 数组被排除）与 URL 安全三个分支（相对路径成功、HTTP 拒绝、`javascript:` 拒绝）。
- [x] 全量 `npm test` 105 通过、0 失败，无既有回归。
- [x] 门为只读：仅 GET 目标页与候选图片，`response.body.cancel()`；无 R2/KV/快照写入。
- [x] 门失败只产生 `IMAGE_ENABLED=false` 与空 `IMAGE_HOSTS`，不阻塞后续文本、互动数、Published、时长等任务。
- [x] 未改已批准规格/计划；未读取、修改、暂存或提交禁止文件。
- [x] 报告内不暴露聚合品牌、账号、内部路径或管线；原始平台名仅出现在文档/测试数据中。

## 7. 顾虑与未验证项

1. **404 根因未验证**：相对 `imageSrc` 解析到 `rebang.today` 源站后全部 404（HTML 响应）。可能是参考站未代理原图、原图托管在原平台 CDN 且页面未携带绝对地址；本轮未抓到完整 SSR（两次 curl 均 45s 超时），不能排除完整 HTML 中存在另一组绝对图片源。此为推测，未验证。
2. **抓取超时与样本代表性**：门样本来自超时截断的 HTML（20 条）；图片门结论 `false` 在本轮证据下成立，但若后续网络环境能取到完整页面，应重跑门脚本再决定是否开启图片。
3. **扫描器边界**：平衡括号扫描假设 items 数组内字符串转义符合 JSON 规范；若真实 RSC 出现未转义控制字符或嵌套异常 chunk，该 chunk 会被 `try/catch` 跳过（不影响其他 chunk）。Task 2 追加畸形 fixture 时需回归此行为。
4. **未做线上图片渲染**：按边界要求，本任务不接入任何图片展示；`IMAGE_ENABLED=false` 期间前端不应请求上述相对路径资源。
