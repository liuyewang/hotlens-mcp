# HotLens MCP — 设计规格



* 日期：2026-12-02

* 状态：已批准（交付面 B：MCP server + 单页文档站）

* 包名：`hotlens-mcp`（npm 已验证未占用）



***

## 1. 目标与非目标

**目标**：让任何 AI Agent 在无中文语境知识的前提下，理解 "此刻中国互联网在讨论什么，以及为什么重要"。

**非目标（首版明确不做）**：



* 账号系统、订阅推送、个性化推荐

* 历史归档与趋势曲线

* 中文界面

* 商业 API 与配额系统

* 实时热榜看板网站（只做单页文档站）



***

## 2. 架构

六层，单向依赖，不允许反向引用：



```
index.ts          入口：创建 server、注册工具、连接 stdio
  └─ tools/       工具层：参数校验、编排、返回 MCP 结构
      └─ enrich/  增强层：调 LLM 做语境解读（BYOK，可缺省）
      └─ sources/ 数据层：每源一个适配器，统一接口
          └─ cache.ts   基础设施：TTL 内存缓存
          └─ errors.ts  基础设施：统一错误 + 人话信息
  └─ config.ts    配置：从环境变量读取，一次加载
  └─ types.ts     领域类型：唯一的真相来源
```

**依赖方向铁律**：`tools` 可以依赖 `sources` 和 `enrich`；`sources` 不能依赖 `tools` 或 `enrich`；`enrich` 不能依赖 `sources`。这样任一层可以单独测试和替换。



***

## 3. 数据层

### 3.1 统一接口



```
interface SourceAdapter {
  id: PlatformId;
  label: string;          // 用于错误信息，如 "Baidu Hot Search"
  requiresCookie: boolean;
  fetch(limit: number): Promise<HotItem[]>;
}
```

### 3.2 领域类型



```
interface HotItem {
  rank: number;
  title: string;          // 原始语言标题
  url: string;
  heat?: string;          // 原始热度字符串，不强转数字
  platform: PlatformId;
  fetched_at: string;     // ISO 8601
}
```

`heat` 保留原始字符串（"17.7 万热度" / "340M views"），因为不同平台的量纲不可比，强转数字会产生假精度。

### 3.3 首版适配器



| 平台          | 端点                                                          | 解析方式                         | 需要 cookie |
| ----------- | ----------------------------------------------------------- | ---------------------------- | --------- |
| Baidu       | `top.baidu.com/board?tab=realtime`                          | HTML 内 `<!--s-data:{...}-->` | 否         |
| Bilibili    | `api.bilibili.com/x/web-interface/ranking/v2`               | 直出 JSON                      | 否         |
| 36Kr        | `36kr.com/hot-list/catalog`                                 | HTML 内 `window.initialState` | 否         |
| Juejin      | `api.juejin.cn/recommend_api/v1/article/recommend_all_feed` | 直出 JSON                      | 否         |
| Hacker News | `hacker-news.firebaseio.com/v0/`                            | 直出 JSON，二次取详情                | 否         |

微博（403）与知乎（401）**首版不实现**，但在 `PlatformId` 枚举中预留，README 标注 "planned, needs cookie"。

### 3.4 降级策略



* 单源失败 → 该源返回空数组，错误进 `warnings` 数组，不影响其他源

* 全部失败 → 抛 `AllSourcesFailedError`，错误信息列出每个源的失败原因

* 缓存命中 → 直接返回，`fetched_at` 保留缓存写入时间，另加 `cached: true`



***

## 4. 增强层（BYOK）

### 4.1 配置



| 环境变量                        | 默认值                         | 说明                     |
| --------------------------- | --------------------------- | ---------------------- |
| `HOTLENS_LLM_API_KEY`       | 无                           | 没有则 `explain_topic` 降级 |
| `HOTLENS_LLM_BASE_URL`      | `https://api.openai.com/v1` | 任何 OpenAI 兼容端点         |
| `HOTLENS_LLM_MODEL`         | `gpt-4o-mini`               | 可换 `deepseek-chat` 等   |
| `HOTLENS_CACHE_TTL_SECONDS` | `300`                       | 热榜缓存时长                 |

### 4.2 输出 schema



```
interface Explanation {
  title_en: string;
  background: string;     // 这人是谁 / 前因
  why_it_matters: string; // 为什么值得注意
  entities: string[];     // 人名、机构、地点
  sentiment: "positive" | "negative" | "neutral" | "contested";
  confidence: "low" | "medium" | "high";
  caveats?: string;       // 模型不确定时自己承认
}
```

`confidence` 与 `caveats` 是刻意设计的：让 Agent 知道什么时候不该把这句话当事实转述。这是可信度设计，不是装饰。

### 4.3 无 key 降级

不报错。返回：



```
{
  "degraded": true,
  "reason": "HOTLENS_LLM_API_KEY not set",
  "item": { ...原始数据... },
  "hint": "Set HOTLENS_LLM_API_KEY to enable English context explanation."
}
```

理由：首次调用绝不能失败。降级也要给出有用的东西。



***

## 5. 工具定义（3 个）

工具描述写给 Agent 读，必须回答 "什么时候该调用我"。

### 5.1 `list_hot_topics`



* 用途：拉取指定平台（或全部）当前热榜

* 参数：`platform?`（枚举，缺省 = 全部）、`limit?`（1–50，默认 20）

* 返回：`{ items: HotItem[], warnings: string[], cached: boolean }`

### 5.2 `explain_topic` ⭐



* 用途：把一个中文热榜标题翻译成英文并解释语境

* 参数：`title`（必填）、`platform?`、`lang?`（默认 `en`）

* 返回：`Explanation` 或降级结构

### 5.3 `cross_platform_view` ⭐



* 用途：同一事件在各平台的排名对比，判断 "谁在炒、谁没报"

* 参数：`query`（必填，关键词）、`platforms?`

* 实现：并发拉全部源 → 对标题做归一化匹配（去标点、去话题符号、子串包含）→ 输出排名表

* 不做向量相似度（首版），用确定性的字符串匹配，可解释、可测试



***

## 6. 错误处理

统一错误类型，每条错误必须包含 `userMessage`（人话）和 `code`（机器可读）。



| 场景   | userMessage                                                                            |
| ---- | -------------------------------------------------------------------------------------- |
| 403  | `Weibo blocked this request (403). Try setting WEIBO_COOKIE, or use another platform.` |
| 超时   | `Baidu did not respond within 8s. The site may be blocking automated requests.`        |
| 解析失败 | `Baidu returned a page we could not parse. The layout may have changed.`               |
| 全部失败 | `All 5 sources failed. Details: ...`                                                   |

禁止把 `ECONNREFUSED`、堆栈直接抛给 Agent。



***

## 7. 测试



* 单元测试：归一化匹配、缓存 TTL、错误映射、prompt 输出校验

* 集成测试：每个适配器一个真实请求（可跳过，用环境变量控制）

* 不做端到端 LLM 测试（成本不可控），改为校验请求体构造正确



***

## 8. 单页站（site/）

四屏：标题 + 原文译文对比 + 安装命令 / 三个工具真实输出 / 数据源列表（含 cookie 标注）/ 安装链接。

静态 HTML + 内联 CSS，无构建步骤，可直接部署到 Cloudflare Pages。



***

## 9. 验收标准



1. `npm run build` 无错误

2. `npx -y hotlens-mcp` 能被 MCP 客户端拉起

3. 三个工具都能返回真实数据

4. 单源失败时其他源照常返回

5. 无 LLM key 时 `explain_topic` 返回降级结构而非报错

6. README 30 秒内能让人说清这是什么