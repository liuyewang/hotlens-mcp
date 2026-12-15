# HotLens MCP

[![npm version](https://img.shields.io/npm/v/hotlens-mcp.svg)](https://www.npmjs.com/package/hotlens-mcp)
[![MCP Registry](https://img.shields.io/badge/MCP%20Registry-io.github.liuyewang%2Fhotlens--mcp-blue)](https://registry.modelcontextprotocol.io/v0/servers?search=hotlens)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Glama MCP listing](https://glama.ai/mcp/servers/liuyewang/hotlens-mcp/badge)](https://glama.ai/mcp/servers/liuyewang/hotlens-mcp)

**What China is talking about right now — and why it matters.**

34 Chinese boards, a free English daily brief, and optional BYOK explanations. No account, no API key, no per-user quota.

An MCP server that lists Chinese trending topics an agent can read alongside the source. Raw headlines like `孙颖莎11比0后笑了` mean nothing to a model without Chinese internet knowledge. The free feed keeps original Chinese titles with source links and `fetched_at`; the daily brief attaches an English headline and one-sentence gloss to the boards it covered that morning; optional BYOK `explain_topic` adds the background, the reason it matters, entities, and a confidence score.

Website: **https://hotlens.ai**
Public board browse page: **https://hotlens.ai/boards**

The browse page keeps original Chinese titles with source links, freshness and captured time. Its current limits, stated plainly:

- English headline and gloss appear only on items the morning brief already covered (exact-title match); an item without them is untranslated, not failed.
- Covers are not promised: the image data gate is closed, so cards may render without a thumbnail.
- Favorites are saved in this browser's own storage only — no account, no cloud sync, no cross-device persistence.

---

## Try it before installing

[![HotLens on Glama](https://glama.ai/mcp/servers/liuyewang/hotlens-mcp/badge)](https://glama.ai/mcp/servers/liuyewang/hotlens-mcp)

The [Glama listing](https://glama.ai/mcp/servers/liuyewang/hotlens-mcp) shows the server's quality score and its five
tools, and lets you test it online through MCP Inspector without installing anything.

---

## The problem

There are already MCP servers that list Chinese hot searches. They all return the same thing: raw Chinese titles.

That is a data feed, not context. An agent that receives `捡14万戒指女生拿到剩余5000酬金` still cannot tell a reader whether this is a crime story, a feel-good story, or a controversy.

HotLens adds the layer that is actually missing: **interpretation**.

---

## Quick start

Requires Node.js 18 or newer. Restart your MCP client after saving the configuration.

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

First prompt:

```text
Use HotLens to list the top 5 current Weibo topics. Keep the original Chinese titles and include source links and fetched_at.
```

Five tools appear after the client restarts. **No account, no API key, no per-user quota.**

---

## What you get

Coverage is deliberately narrow. Thirty-four boards, chosen because they are the ones people actually read — not a mirror of a 4,000-board directory where most entries go stale.

<!-- AUTO:boards:start -->
| Vertical | Boards |
|---|---|
| News 综合新闻 | Weibo · Zhihu Daily · MFA · **WeChat Official Accounts*** · Zhihu · Baidu |
| Technology 科技 | 36Kr 24-Hour Hot List · 36Kr Most Saved · Huxiu · SSPAI · Juejin · CSDN · GitHub · CYZone · ZCOOL · **WeChat Official Accounts*** |
| Entertainment 娱乐 | Bilibili · Douyin · Douban Movies · **WeChat Official Accounts*** · WeChat Read · Xiaohongshu* |
| Community 社区 | Baidu Tieba |
| Shopping 购物 | Taobao/Tmall Best Sellers · Taobao/Tmall Daily Deals · Pinduoduo · Remai Today |
| Finance 财经 | Xueqiu · Yicai · East Money · Sina Finance |
| Government 政府与官方数据 | NBS Data Insights · NBS Latest Releases |
| Newspapers 报纸 | NBD · Southern Metropolis Daily · China Education Daily |
| General 综合 | **WeChat Official Accounts*** · Xiaohongshu* |
<!-- AUTO:boards:end -->

A `*` marks a board that belongs to several verticals, so it appears in more than one row above — `*` is one board listed twice, not two boards. Verticals are **tags, not drawers**. A mixed board is listed under every vertical it belongs to and carries a `primary` marker: WeChat Official Accounts is tagged `ent`, `general`, `news` and `tech`, because its front page runs roughly 60% technology, finance and politics despite being filed under entertainment. `list_hot_topics({category: "tech"})` returns it; `list_hot_topics({category: "general"})` returns the mixed boards as a group.

Two verticals need a word of explanation. **Government** holds the National Bureau of Statistics: one board is its data releases, the other is its read-outs, kept apart from Finance because a reader looking for an official number should not have to sift through stock commentary. **Newspapers** are not rankings at all — no rank, no heat score, each item is a page headline from that day's edition (`GA01` front page, `GA02` editorial). They answer "what is on tomorrow's front page", which is a different question from "what is trending", so they get their own row rather than being passed off as a chart.

Freshness: **real-time webhook pushes are the primary path; a daily watchlist snapshot is the floor.** Every response carries `source` (`webhook` or `snapshot`) and `generated_at`, so a caller can always tell how old an answer is.

---

## Tools

### `list_hot_topics`

What is trending right now, by vertical or by board.

```
list_hot_topics({ category: "finance", limit: 10 })    // Xueqiu + 第一财经 + 东方财富
list_hot_topics({ category: "shopping", limit: 10 })   // Taobao + Pinduoduo
list_hot_topics({ platform: "weibo", limit: 10 })
list_hot_topics({ lang: "en", limit: 20 })             // attach English where the brief covers it
```

`category` takes `news`, `tech`, `ent`, `community`, `shopping` or `finance` and merges every board in that vertical.

Returns `rank`, `title`, `url`, `heat`, `platform`, `fetched_at` per item, plus a `warnings` array for any source that failed.

With `lang: "en"`, every item whose headline the morning brief already saw gains `title_en` and `gloss`, matched by exact title — free, and never a model call. An item without them was not in the brief; that means untranslated, not failed.

### `list_boards`

The catalogue of what exists. Now short and honest: 34 boards, every one of them readable.

```
list_boards({ category: "finance", limit: 20 })
list_boards({ query: "pinduoduo" })
```

No account, no API key, no per-user quota. Returns `hashid` and `domain` for each board — pass either to `list_hot_topics` as `board`.

Why this exists: a general feed answers "what is China talking about", but not "what are Chinese *retail investors* arguing about". Those are different boards.

```
list_hot_topics({ board: "xueqiu", limit: 10 })
```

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

### `get_history`

Read back past days from the local archive. Useful for "when did this start" questions that a live feed cannot answer.

---

## Enabling explanations (BYOK)

Listing and cross-platform work with no configuration at all. Only `explain_topic` needs a model, because turning a headline into background requires generation, not lookup.

| Variable | Default | Notes |
|---|---|---|
| `HOTLENS_LLM_API_KEY` | — | If unset, `explain_topic` returns a degraded response instead of failing |
| `HOTLENS_LLM_BASE_URL` | `https://api.openai.com/v1` | Any OpenAI-compatible endpoint |
| `HOTLENS_LLM_MODEL` | `gpt-4o-mini` | e.g. `deepseek-chat`, `qwen-plus` |
| `HOTLENS_CACHE_TTL_SECONDS` | `300` | Per-platform cache |
| `HOTLENS_REQUEST_TIMEOUT_MS` | `8000` | Per-source timeout |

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

Without a key, `list_hot_topics`, `list_boards` and `cross_platform_view` still work fully. Only `explain_topic` degrades.

**There is no `HOTLENS_TOPHUB_KEY` any more.** Earlier versions accepted it to reach boards outside a small free tier. That tier is gone: everything the service covers is free, so the variable would only be a way to spend money by accident.

---

## Where the data comes from

Three paths, in order of freshness:

1. **Webhook.** The upstream aggregator pushes a board to us when it changes. Stored in the edge cache, served immediately.
2. **Snapshot.** A daily watchlist job re-fetches the boards once a day. This is the floor, not the ceiling: if a push is missed, the answer is at most a day old, never months.
3. **Direct scrape.** Xiaohongshu, Pinduoduo and WeChat Official Accounts are parsed from `rebang.today`. The first two stopped updating upstream — its `/nodes` still answers, but with a cache weeks old. WeChat Official Accounts never had an upstream board at all, so there is nothing to inherit.

Some boards are also fetched from their own public endpoints at call time (Weibo, Douyin, Baidu, Bilibili, Juejin, Hacker News). Those fail independently: one 403 does not take down the others, and `warnings` names which one broke.

Weibo and Douyin both return 403 to a client that looks like a bare script. With a browser User-Agent and the matching Referer they answer with full JSON and need no login cookie — as of 2026-12-02 that is enough.

---

## The public API

The MCP server is a client of `https://api.hotlens.ai`, which is open to anyone with the same terms: no account, no API key, no per-user quota.

Paths are byte-compatible with `api.tophubdata.com`, so existing code only needs its hostname changed:

```bash
curl 'https://api.hotlens.ai/nodes/KqndgxeLl9?limit=20'   # same shape as upstream
curl 'https://api.hotlens.ai/v1/snapshot/finance?boards=10'
curl 'https://api.hotlens.ai/v1/catalogue'
```

`/search`, `/hot`, `/calendar/*`, `/historys` and `/nodes/:hashid/historys` return **501** rather than a result. They each bill per call upstream, and this service has no billing path at all — a 501 with an explanation is better than a charge nobody expected.

---

## License

MIT.
