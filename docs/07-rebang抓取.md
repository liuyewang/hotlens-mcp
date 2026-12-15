# rebang.today 抓取：补 tophub 已死的榜，和它从来没有的榜

> 建立日期：2026-12-02 ｜ 最近重构：2026-12-03
> 适用：小红书、拼多多、微信公众号
> 程序：
>
> - 抓取：`~/.hotlens/ego/fetch-rebang.js`（ego-browser）
> - 落库：`~/.hotlens/rebang-fetch.mjs`
> - 数据落点：KV `snapshot:rebang:0`

## 零、当前实现（2026-12-03 起，读这一节就够）

**三个榜全部走 ego-browser 的真实 Chromium，一次 task space 抓完，实测 2.2 秒。**

| 榜 | URL | group | extra 口径 |
| --- | --- | --- | --- |
| 小红书 | `rebang.today/ent?tab=xiaohongshu` | `ent` | 热度 `1405万` |
| 拼多多 | `rebang.today/shopping?tab=pdd` | `shopping` | `券后¥10.90 · 销量2180` |
| 微信公众号 | `rebang.today/?tab=wechat` | `ent` | `虎嗅APP · 44分钟前` |

**为什么从「curl 抓两个 + 浏览器抓一个」合并成「全走浏览器」**：公众号是客户端渲染的，curl 只能拿到骨架屏，浏览器这条路本来就必须有。既然必须开，SSR 那两个也并进来，改版时只维护一套选择器——不用再分辨「是页面变了，还是解析器写错了」。

**一个关键实现细节**：取卡片文本必须用 `innerText` 而不是 `textContent`。`textContent` 会把 `11-28` 和 `1405万` 粘成 `11-281405万`，日期与热度之间的分隔没了，正则直接断掉。

调用链：

```
launchd(07:10/13:10/19:10/23:50)
  └─ rebang-daily.sh
      └─ rebang-fetch.mjs
          ├─ ego-browser nodejs < ego/fetch-rebang.js   → rebang-latest.json
          ├─ 失败榜沿用上一轮分片数据（不让空数组覆盖好数据）
          └─ 写 snapshot:rebang:0 + 更新 snapshot:index
```

**下面第二到七节是 2026-12-02 的 curl 方案，已停用，保留作故障对照**——如果哪天 ego 路径出问题要退回静态解析，这里记着当时的口径和正则。



***

## 一、为什么需要这个程序

tophubdata 的小红书、拼多多两个榜**已长期停更**，但接口不会报错 ——`/nodes/:hashid` 照样返回数据，那是最后一次成功抓取的历史缓存。这就是坑所在：**看起来正常，其实是几个月前的货**。

实测证据（2026-12-02）：



| hashid       | 榜          | 2026-11-25 \~ 12-02 快照数 |
| ------------ | ---------- | ----------------------- |
| `L4MdA5ldxD` | 小红书 热榜     | **0 / 7 天**             |
| `ARe1QZ2e7n` | 拼多多 实时热销榜  | **0 / 7 天**             |
| `8Rv2k9ndLw` | 拼多多 今日爆单榜  | 0（且与实时热销榜内容重复）          |
| `KqndgxeLl9` | 微博 热搜榜（对照） | 正常                      |

内容侧的旁证更直白：拼多多榜里第二条是「润本驱蚊液夏季户外驱蚊」，而当时是 12 月。

**结论：这两个榜不能再用 tophub 的&#x20;**`/nodes`**，必须换源。**

## 二、为什么是 rebang.today



* 数据是活的（榜单里有当天 / 前一天的内容）

* 服务端渲染，数据直接编在 HTML 里，**不需要执行 JavaScript**

* 与 tophub 同属「今日热榜」体系，榜单口径接近

**为什么不用官方 API**：rebang 没有可发现的 JSON 接口，页面里既无 `__NEXT_DATA__` 也无 `/api/` 路径，只能解析 DOM。

## 三、抓取流程

### 3.1 两个入口



| 目标  | 页面                                         |
| --- | ------------------------------------------ |
| 小红书 | `https://rebang.today/ent?tab=xiaohongshu` |
| 拼多多 | `https://rebang.today/shopping?tab=pdd`    |

### 3.2 请求要点



* **必须伪装 UA**，否则可能被拦。用桌面 Chrome 的 UA。

* 页面约 1 MB，超时设 40 秒。

* 无需 cookie，无需登录。

### 3.3 解析规则

DOM 结构以 `group/item-card` 为卡片分隔。**只依赖两个语义属性**，不依赖任何 Tailwind 类名（类名是最容易变的）：



| 字段 | 取自                                                  |
| -- | --------------------------------------------------- |
| 标题 | `a[aria-label]` 中「打开图片：」之后的部分                       |
| 链接 | `a[data-item-primary-link="true"]` 的 `href`         |
| 排名 | `data-testid="item-layout-1002-rank"` 的数字，取不到就用顺序兜底 |

**卡片纯文本的形态**（剥掉标签后）：



* 小红书：`1 00:29 标题 11-28 1405万 19.6万`

  —— 依次是排名、视频时长、标题、日期、热度、点赞

* 拼多多：`1 标题 券后 ¥20.00 满¥21减¥21 销量 17.8万+`

### 3.4 字段收敛（与其它榜对齐）

`RawItem` 在 Worker 里只有 `rank / title / url / extra / description / thumbnail`，其中后三个可选。为了和微博榜（`extra: "1.1M"`）这类保持一致，`extra` **刻意做成单值短标签**：



| 榜   | extra 取值                                              |
| --- | ----------------------------------------------------- |
| 小红书 | `1405万`（锚在日期后取第一个热度值，避开 `00:29` 这种时长和 `19.6万` 这种次要指标） |
| 拼多多 | `券后¥20.00 · 销量17.8万+`（商品榜的主指标就是价格与销量）                 |

`thumbnail` 留空：图片是客户端懒加载的，服务端 HTML 里只有一个空容器 + 排名角标。要拿图必须执行 JS，代价不划算。

`description` 留空。

### 3.5 落库



```
抓页面 → 解析 → 组装 ShardPayload{category:"rebang", shard:0}
       → KV PUT snapshot:rebang:0
       → 读 snapshot:index，写入两榜映射 → rebang:0
       → 本地留副本 ~/.hotlens/rebang/<时间戳>.json
```

**hashid 沿用 tophub 的旧 id**（`L4MdA5ldxD`、`ARe1QZ2e7n`）。换新 id 等于让所有已在调用的客户端改代码，没必要；来源记在分片的 `category: "rebang"` 和 `source_url` 里。

## 四、四道防线

程序里刻意加了四个保险，都是踩过坑之后加的：



1. **少于 5 条判失败**。页面改版或被拦时，解析器往往返回 0\~2 条而不是报错，这种结果绝不能覆盖线上好数据。

2. **全失败则不动线上**。`okCount === 0` 直接退出，保留上一轮数据。

3. **失败榜带 error 字段但仍写入**。区分「榜是空的」和「没抓到」，前者少见，后者常见。

4. **本地留副本**。KV 被误写还能恢复。

## 五、运行



```
# 试运行，只解析不上传
CF_TOKEN=... node ~/.hotlens/rebang-fetch.mjs --dry

# 正式
CF_TOKEN=... node ~/.hotlens/rebang-fetch.mjs
```

`CF_TOKEN`：`/Users/guan/Documents/ChatGPT/热榜2英文MCP/.env` 里的 `CLOUDFLARE_API_TOKEN`。

耗时实测约 **6 秒**（两个页面）。

## 六、维护

**这个程序会因为 rebang 改版而失效，这是它唯一的、但一定会发生的失效模式。**

改版时的表现与处置：



| 现象                     | 原因                | 处置                          |
| ---------------------- | ----------------- | --------------------------- |
| 解析条数 < 5，程序报「疑似页面结构变化」 | 卡片结构变了            | 重新看 HTML，改 `parse()` 里的三个正则 |
| HTTP 403               | UA 被识别            | 换 UA                        |
| 线上榜返回 502              | 分片里是上一轮的 error 记录 | 程序下次成功运行会自动覆盖               |

**解析器只依赖&#x20;**`aria-label`**&#x20;和&#x20;**`data-item-primary-link`**&#x20;两个属性**，这两个是为无障碍和自动化测试服务的，比样式类名稳定得多。改版时优先检查它们是否还在。

## 七、待办



* [ ] 定时任务尚未配置（建议每天 4 次：数据量大但单次仅 6 秒）

* [ ] 小红书热度与点赞两个指标的取舍已定（取热度），若后续想同时保留，可在 `extra` 里拼成 `热度1405万 · 赞19.6万`

* [ ] 拼多多 18 个细分榜（百货 / 美食 / 居家 / 数码…）尚未纳入，目前只取主榜
---

## 八、微信公众号榜（2026-12-03 新增）

地址是 `https://rebang.today/?tab=wechat`，但导航里显示的文字是「公众号」，不是「微信」——搜「微信」会误入 `weread`（微信读书），那是另一个榜。

### 8.1 为什么必须用浏览器

这个榜和上面两个不是一个技术栈，逐层试过：

| 尝试 | 结果 |
| --- | --- |
| curl + 桌面 UA | 200 / 1.0 MB，但 `article` 计数为 0 |
| 猜 `/api/latest`、`/api/items`、`/api/list` | 全 404，HTML 里没有任何 `/api/` 字面量 |
| Next.js RSC（`RSC: 1`） | 307 → 614 KB flight 数据，里面只有 24 条 SEO 文案，无标题 |
| Chrome `--dump-dom`（含 20s 虚拟时间） | 820 KB，`article` 仍为 0——拿到的是 SPA 外壳 |
| **ego-browser（真实 Chromium）** | **20 条，一次成功** |

结论：数据是客户端 `useEffect` 异步取回后再渲染的，静态路径没有出路。

### 8.2 程序与调用关系

- 抓取脚本：`ops/ego/fetch-rebang.js`（ego-browser 脚本，非普通 node）。**2026-12-03 起三个榜共用一个抓取器**，原来单独的 `fetch-wechat.js` 已并入并删除
- 运行副本：`~/.hotlens/ego/fetch-rebang.js`，由 `ops/install.sh` 同步
- 产出：`~/.hotlens/rebang/rebang-latest.json`（三个榜合一个文件，不再是每榜一个）
- 由 `rebang-fetch.mjs` 的 TARGET 列表统一调用，**不单独排定时任务**，跟着 rebang 的 07:10 / 13:10 / 19:10 / 23:50 一起跑
- 抓取器会先删旧文件再跑 ego：否则 ego 挂掉时会读到上一轮的陈旧数据，当成今天的写上线

### 8.3 字段对齐（与其他榜一致）

| 字段 | 其他榜 | 公众号榜 |
| --- | --- | --- |
| `extra` | 热度 `1.1M` / `1405万` | `虎嗅APP · 33分钟前` |
| `description` | 空 | 导语，最多 140 字 |

公众号榜没有热度值，它按「最新」排序，所以 `extra` 用「公众号 · 相对时间」，这是它唯一可比的指标。DOM 选择器：

- 标题 `a[data-item-title-link]`
- 摘要 `a.mt-2.hidden`
- 公众号名 `span.min-w-0.truncate`
- 时间 `span.shrink-0.font-medium`

### 8.4 分组与 hashid

每个榜带两个字段：

| 字段 | 语义 | 示例 |
|---|---|---|
| `group` | 主分类，单值，等于 `groups[0]` | `"ent"` |
| `groups` | 全部归属，数组，主分类在首位 | `["ent", "general", "news", "tech"]` |

当前配置：

| 榜 | hashid | group（主） | groups（全部） |
|---|---|---|---|
| 小红书 | `L4MdA5ldxD` | `ent` | `ent`, `general` |
| 拼多多 | `ARe1QZ2e7n` | `shopping` | `shopping` |
| 微信公众号 | `WxPub00001` | `ent` | `ent`, `general`, `news`, `tech` |

**为什么是标签而不是单选。** 微信榜默认按「热门」排，实测前 20 条里科技/财经/时评约六成（中芯国际、黄仁勋、荷兰很愤怒、AI 办公烧 10 亿），纯娱乐不到两成。单选分类下只有两个选择：让 `ent` 混进时评，或者让 `tech` 排除微信。多标签把这个问题解掉了——主分类仍是用户定的 `ent`，但查 `?category=tech` 的调用方也能拿到微信的科技内容，不会因为分类口径漏数据。

**实现要点。**

- `boardGroups()` 是唯一读取归属的地方，别名（`entertainment → ent`）在这里解析。旧分片里只有 `group` 没有 `groups` 时自动回退成 `[group]`，所以 36 个历史榜零迁移。
- `/v1/snapshot/:category` 用 `boardGroups(b).includes(category)` 命中。
- `/v1/categories` 把同一个榜列在它所有 `groups` 下，每条带 `primary` 标出主分类；`total` 仍是**去重后的榜数**（36），各分类的榜数相加会大于 36，这是标签的预期表现，不是 bug。
- 实测（2026-12-03）：`ent` 8 / `general` 2 / `shopping` 6 / `news` 4 / `tech` 12 / `finance` 6 / `community` 2，其中 `general` 下两个榜都标 `primary=ent`。

**`general` 是新增的第 7 个分类**，面向"我全都要"的调用方。目前没有榜以它为**主**分类，全部是标签命中——这符合它的定位：它回答"哪些榜内容混合"，而不是抢走微信的主分类。

### 8.5 只取首屏 20 条


页面是无限滚动（底部 `status "滚动到底部自动加载更多"`），只取首屏 20 条，与小红书/拼多多一致。要更多得在 ego 脚本里加滚动。

---

## 九、小红书真实字段映射（2026-12-04 起，当前实现）

本节是当前在跑口径；第二到七节的旧 curl 方案仍只作故障对照。采集脚本仍是 `ops/ego/fetch-rebang.js`（ego-browser 真实 Chromium）+ `ops/rebang-fetch.mjs`；云端 API / Mac ego 补充方案目前仍是已批准计划，**尚未上线**，不在本节口径内。

### 9.1 同页 RSC 提取，不发第二个请求

小红书（`kind: "hot"`）复用已经加载好的页面：取 `document.documentElement.outerHTML` 直接解析，**不二次 goto、不新增整页请求**。`extractXhsItems(html)`（`ops/lib/xhs-item.mjs`）：

- 解码 `self.__next_f.push([1,...])` 字符串字面量；
- 在解码文本中按 `"items":[` 定位，用字符串/转义感知的平衡括号扫描切出完整 JSON 数组；
- 仅保留每个元素同时具备 `itemKey` 与 `href` 的条目；无关 `items` 数组被排除。

### 9.2 按 canonical URL 配对，不按下标或标题

DOM 行与 RSC 原始条目以 **canonical href** 为键配对：去掉 URL 的 hash 后建 Map，DOM 行用同一规范化函数查回原始条目。不按数组下标、不按标题复制字段。配对 miss 时 `enriched` 为空对象，条目只保留 DOM 上的 `extra` / `description`，缺什么就是什么，不补造字段。

### 9.3 可选字段与逐字段省略

`mapXhsItem` 只把来源里真实存在且通过校验的值展开进条目；字段缺失或非法即**省略该字段**，不伪造、不填零、不回退卡片文本：

| 字段 | 来源 | 省略条件 |
| --- | --- | --- |
| `description` | RSC `desc` 去空白 | 为空 / 缺失 |
| `published_at` | 秒级 Unix 时间戳转 ISO | 毫秒级、非法字符串、非数字、缺失 |
| `duration_sec` | 仅 `isVideo === true` 且覆盖层时长可解析 | 非视频、`mm:ss`/`hh:mm:ss` 之外的书写、分/秒越界（≥60）、`00:00`、非数字、缺失 |
| `interactions` | `view/like/comment/star` → `views/likes/comments/saves` | 各计数器为空即剔除该键；整组为空则省略 |
| `thumbnail` | 仅当配置了 `imageBase` 且安全解析器给出完整 HTTPS 候选 | 无 `imageBase`、相对路径、HTTP / `javascript:` / 空值 / 非法 URL / 内嵌用户名密码 |

### 9.4 `extra` 口径保持兼容

既有卡片短标签原样保留：小红书 `hotExtra` 取日期后第一个热度值；拼多多 `priceExtra` 取价格与销量；公众号取「账号 · 相对时间」。RSC 映射出的可选字段展开在同一条目上，**不覆盖既有 `extra`**。

### 9.5 图片门结论（Task 1，2026-12-04）

真实数据门判定**未通过**：`IMAGE_ENABLED=false`、`IMAGE_HOSTS=[]`（门证据见 `docs/reports/HotLens-boards-data-gate-2026-12-04.md`）。因此 targets 未配置 `imageBase`，小红书相对封面不写入 `thumbnail`；门翻转之前，前端也不应请求这些相对路径图片。404 的根因（源站未代理原图 / 原图在原平台 CDN 而页面未带绝对地址）本轮未验证。

### 9.6 运行时副本同步与 dry-run

- 解析器 `ops/lib/xhs-item.mjs` 与抓取器 `ops/ego/fetch-rebang.js` 都是**复制**到运行时目录 `~/.hotlens/` 的真实副本（不用软链；TCC 原因见 `ops/install.sh` 头注释）。同步：

  ```bash
  ops/install.sh --dry   # 只列会更新/一致的文件，不写入
  ops/install.sh         # 正式同步；覆盖前对已有副本留 .bak
  ```

- 试运行、不上传：

  ```bash
  CF_TOKEN=... node ~/.hotlens/rebang-fetch.mjs --dry
  ```

  `--dry` 不读取上一轮快照、不发布分片；本地留一份带 `dry: true` 的运行报告，stdout 打印成功 / 可服务 / 降级计数。分片未过发布门时退出码 1，不覆盖线上 last-good。正式发布去掉 `--dry`；R2 ingest 未配置时才回退旧 KV。
