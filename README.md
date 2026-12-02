# HotLens MCP

[![npm version](https://img.shields.io/npm/v/hotlens-mcp.svg)](https://www.npmjs.com/package/hotlens-mcp)
[![MCP Registry](https://img.shields.io/badge/MCP%20Registry-io.github.liuyewang%2Fhotlens--mcp-blue)](https://registry.modelcontextprotocol.io/v0/servers?search=hotlens)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**What China is talking about right now — and why it matters.**

An MCP server that turns Chinese trending topics into English context an agent can actually use. Raw headlines like `孙颖莎11比0后笑了` mean nothing to a model without Chinese internet knowledge. HotLens returns the English headline, the background, the reason it matters, and a confidence score.

Website: **https://hotlens.ai**

---

## The problem

There are already MCP servers that list Chinese hot searches. They all return the same thing: raw Chinese titles.

That is a data feed, not context. An agent that receives `捡14万戒指女生拿到剩余5000酬金` still cannot tell a reader whether this is a crime story, a feel-good story, or a controversy.

HotLens adds the layer that is actually missing: **interpretation**.

---

## Quick start

Add this to your MCP client config:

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

Restart the client. Three tools appear.

No account. No API key required to start.

---

## Tools

### `list_hot_topics`

What is trending, right now, on Weibo, Douyin, Baidu, Bilibili, Juejin and Hacker News.

```
list_hot_topics({ platform: "weibo", limit: 10 })
```

Returns `rank`, `title`, `url`, `heat`, `platform`, `fetched_at` per item, plus a `warnings` array for any source that failed.

### `explain_topic` — the core tool

Give it one raw title. Get back:

| Field | Meaning |
|---|---|
| `title_en` | Faithful English rendering, names in pinyin |
| `background` | Who and what is involved, immediate context |
| `why_it_matters` | Why a reader outside China should care |
| `entities` | Named people, organizations, places |
| `sentiment` | `positive` / `negative` / `neutral` / `contested` |
| `confidence` | `low` / `medium` / `high` |
| `caveats` | Present when the model is unsure — read it |

`confidence` and `caveats` are deliberate. They tell the agent when **not** to repeat something as fact.

### `cross_platform_view`

Is one event big everywhere, or only on one platform?

```
cross_platform_view({ query: "孙颖莎", limit: 30 })
```

Returns each platform's rank for that topic, plus `platforms_silent`. A `null` rank means "not found in the scanned depth" — **not** proof of censorship. The response says so explicitly.

---

## Enabling explanations (BYOK)

`explain_topic` needs an LLM. Bring your own key; it never leaves your machine except to the provider you configure.

| Variable | Default | Notes |
|---|---|---|
| `HOTLENS_LLM_API_KEY` | — | If unset, `explain_topic` returns a degraded response instead of failing |
| `HOTLENS_LLM_BASE_URL` | `https://api.openai.com/v1` | Any OpenAI-compatible endpoint |
| `HOTLENS_LLM_MODEL` | `gpt-4o-mini` | e.g. `deepseek-chat`, `qwen-plus` |
| `HOTLENS_CACHE_TTL_SECONDS` | `300` | Per-platform cache |
| `HOTLENS_REQUEST_TIMEOUT_MS` | `8000` | Per-source timeout |

Example with a cheaper provider:

```json
{
  "mcpServers": {
    "hotlens": {
      "command": "npx",
      "args": ["-y", "hotlens-mcp"],
      "env": {
        "HOTLENS_LLM_API_KEY": "sk-...",
        "HOTLENS_LLM_BASE_URL": "https://api.deepseek.com/v1",
        "HOTLENS_LLM_MODEL": "deepseek-chat"
      }
    }
  }
}
```

Without a key, `list_hot_topics` and `cross_platform_view` still work fully. Only `explain_topic` degrades.

---

## Sources

| Platform | Status | Cookie needed |
|---|---|---|
| Weibo Hot Search | working | no |
| Douyin Hot Search | working | no |
| Baidu Hot Search | working | no |
| Bilibili Ranking | working | no |
| Juejin | working | no |
| Hacker News | working | no |
| Zhihu | planned | yes |
| 36Kr | not planned | JS-rendered page, signed API |

Weibo and Douyin both return 403 to a client that looks like a bare script. With a browser User-Agent and the matching Referer they answer with full JSON and need no login cookie — as of 2026-12-02 that is enough. Zhihu still requires an authenticated cookie, so it stays planned.

Each source fails independently: one 403 does not take down the other five.

---

## Design notes

- **Three tools, not five.** More tools means the agent has more ways to pick the wrong one on the first call.
- **Failures speak English.** You will see `Baidu returned a page we could not parse. The layout may have changed.` — never a stack trace.
- **No key is not an error.** First calls must succeed, even degraded.
- **`heat` stays a string.** `17.7 万热度` and `340` points are not comparable; converting them to numbers invents precision.

---

## Roadmap

- [ ] Zhihu adapter with optional cookie support
- [ ] Cross-platform entity linking (same event, different wording)
- [ ] Historical snapshot store
- [ ] Hosted endpoint for agents that cannot run npx
- [ ] Glama / Smithery / mcp.so listings

---

## 中文说明

一个把「中国热榜」翻成「英文语境」的 MCP server。

现有同类工具只给原始中文标题，海外 Agent 拿到之后无法理解。HotLens 补的是判断层：英文标题、背景、为什么重要、关键实体、可信度。

三个工具：`list_hot_topics`（拉取）、`explain_topic`（解读，核心）、`cross_platform_view`（跨平台对比）。

六个数据源：微博、抖音、百度、B 站、掘金、Hacker News。

用自己的 LLM key（BYOK），不配置也能用，只是 `explain_topic` 会降级返回原始数据。

## License

MIT
