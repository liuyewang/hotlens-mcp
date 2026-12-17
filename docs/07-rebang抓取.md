# 自采榜维护与排障

小红书、拼多多、微信公众号通过 Ego Lite 读取。按[注册表](../registry/boards.json)维护来源，核对[生成的采集配置](../ops/ego/rebang-targets.json)。截至 2026-12-17，三个目标最低均为 5 条，通常取前 20 条。

| 榜 | hashid | 主分类 | 其他分类 | 附加信息 |
|---|---|---|---|---|
| 小红书 | L4MdA5ldxD | general | ent | 热度 |
| 拼多多 | ARe1QZ2e7n | shopping | 无 | 价格与销量 |
| 微信公众号 | WxPub00001 | general | ent、news、tech | 公众号与相对时间 |

## 先分清两条采集路径

- [旧 Mac 任务](../ops/rebang-fetch.mjs)通过[批量抓取器](../ops/ego/fetch-rebang.js)一次抓三个榜。运行副本在 `~/.hotlens`。
- [云端派单的消费者](../ops/ego-consumer.mjs)通过[单榜抓取器](../ops/ego/consumer-fetch.js)逐榜回写。旧任务恢复不代表消费者通过。
- 两条路径共用[标签页和等待逻辑](../ops/lib/ego-page.mjs)。先排查标签页访问、页面选择器和实际卡片数，再看回执和归档。一个卡片可能有多个链接，不能用链接总数推算条数。

## 页面改版后检查

1. 核对目标 URL、页面标题、卡片和表格视图。用 `innerText` 保留日期和热度的文本边界。
2. 公众号需要浏览器执行脚本。核对原文标题、摘要、账号与时间，不从相对时间推断采集时刻。
3. 新旧路径分别验证。失败保留最近一次成功结果及原时间。核对公开单榜与所属分类，详见[运行手册](ops-cloud-mac-runbook.md)。
4. 需要追溯旧 curl 解析器时看[历史实现](https://github.com/liuyewang/hotlens-mcp/blob/1397daa/docs/07-rebang抓取.md)。其中待办与运行命令已过时。

## 小红书字段映射

### 同页 RSC 提取，不发第二个请求

小红书（`kind: "hot"`）复用已经加载好的页面：取 `document.documentElement.outerHTML` 直接解析，**不二次 goto、不新增整页请求**。`extractXhsItems(html)`（`ops/lib/xhs-item.mjs`）：

- 解码 `self.__next_f.push([1,...])` 字符串字面量；
- 在解码文本中按 `"items":[` 定位，用字符串/转义感知的平衡括号扫描切出完整 JSON 数组；
- 仅保留每个元素同时具备 `itemKey` 与 `href` 的条目；无关 `items` 数组被排除。

### 按 canonical URL 配对，不按下标或标题

DOM 行与 RSC 原始条目以 **canonical href** 为键配对：去掉 URL 的 hash 后建 Map，DOM 行用同一规范化函数查回原始条目。不按数组下标、不按标题复制字段。配对 miss 时 `enriched` 为空对象，条目只保留 DOM 上的 `extra` / `description`，缺什么就是什么，不补造字段。

### 可选字段与逐字段省略

`mapXhsItem` 只把来源里真实存在且通过校验的值展开进条目；字段缺失或非法即**省略该字段**，不伪造、不填零、不回退卡片文本：

| 字段 | 来源 | 省略条件 |
| --- | --- | --- |
| `description` | RSC `desc` 去空白 | 为空 / 缺失 |
| `published_at` | 秒级 Unix 时间戳转 ISO | 毫秒级、非法字符串、非数字、缺失 |
| `duration_sec` | 仅 `isVideo === true` 且覆盖层时长可解析 | 非视频、`mm:ss`/`hh:mm:ss` 之外的书写、分/秒越界（≥60）、`00:00`、非数字、缺失 |
| `interactions` | `view/like/comment/star` → `views/likes/comments/saves` | 各计数器为空即剔除该键；整组为空则省略 |
| `thumbnail` | 仅当配置了 `imageBase` 且安全解析器给出完整 HTTPS 候选 | 无 `imageBase`、相对路径、HTTP / `javascript:` / 空值 / 非法 URL / 内嵌用户名密码 |

### `extra` 口径保持兼容

既有卡片短标签原样保留：小红书 `hotExtra` 取日期后第一个热度值；拼多多 `priceExtra` 取价格与销量；公众号取「账号 · 相对时间」。RSC 映射出的可选字段展开在同一条目上，**不覆盖既有 `extra`**。

### 图片门结论（Task 1，2026-12-04）

真实数据门判定**未通过**：`IMAGE_ENABLED=false`、`IMAGE_HOSTS=[]`（见[图片验收记录](reports/HotLens-boards-data-gate-2026-12-04.md)）。因此 targets 未配置 `imageBase`，小红书相对封面不写入 `thumbnail`；门翻转之前，前端也不应请求这些相对路径图片。404 的根因（源站未代理原图 / 原图在原平台 CDN 而页面未带绝对地址）本轮未验证。

### 运行时副本同步与 dry-run

- 解析器 `ops/lib/xhs-item.mjs` 与抓取器 `ops/ego/fetch-rebang.js` 都是**复制**到运行时目录 `~/.hotlens/` 的真实副本（不用软链；TCC 原因见 `ops/install.sh` 头注释）。同步：

  ```bash
  ops/install.sh --dry   # 只列会更新/一致的文件，不写入
  ops/install.sh         # 正式同步；覆盖前对已有副本留 .bak
  ```

- 试运行、不上传：

  ```bash
  node ~/.hotlens/rebang-fetch.mjs --dry
  ```

  `--dry` 不读取上一轮快照、不发布分片；本地留一份带 `dry: true` 的运行报告，stdout 打印成功 / 可服务 / 降级计数。分片未过发布门时退出码 1，不覆盖线上 last-good。正式发布去掉 `--dry`；R2 ingest 未配置时才回退旧 KV。
