# hotlens-api

`api.hotlens.ai` — a curated, snapshot-backed view of China's trending boards,
free to call, no key required.

## What this is now

It started as a thin proxy onto `api.tophubdata.com`: same paths, same fields,
you bring your own key and pay per call. Two things changed.

**It stopped being free for us to be generous.** Serving all 3,993 upstream
boards twice a day cost about ¥1,055/month for data nobody read. The catalogue
is now the 34 boards we actually watch, and the cost is around ¥42/month.

**It stopped forwarding.** The Worker holds no upstream key, and no caller's
request ever reaches upstream. Everything served here is read from KV or the
Cache API, written by jobs running on the owner's machine. There is no code path
here that can spend money.

What survived is the shape: `/nodes` and `/nodes/:hashid` still answer with
upstream's field names, so code written against
[the upstream docs](https://www.tophubdata.com/documentation.md) works after
changing one string.

```diff
- https://api.tophubdata.com/nodes?p=1
+ https://api.hotlens.ai/nodes?p=1
```

## Endpoints

### Curated — start here

| Path | Returns |
|---|---|
| `GET /v1/categories` | All 34 boards grouped into 9 verticals. Each board carries `primary` and `groups`. The right first call. |
| `GET /v1/catalogue` | The 34 boards as one flat list. |
| `GET /v1/snapshot/:category` | One vertical, merged. `?boards=N` to widen. |
| `GET /v1/boards/:hashid` | One board in this project's format, with `source` (`webhook` / `snapshot`) and `generated_at`. |

Verticals are **tags, not drawers**: WeChat Official Accounts belongs to `ent`,
`general`, `news` and `tech` at once, so it appears in four of them and `total`
counts it once. Adding up the per-vertical counts gives 38, not 34.

### Upstream-compatible

| Path | Notes |
|---|---|
| `GET /nodes?p=N` | The full upstream catalogue, 100 per page. Free, upstream-shaped. |
| `GET /nodes/:hashid` | One board, upstream field names. `?lang=en` adds an `en` block. |

`/search`, `/hot`, `/calendar/*` and `/nodes/:hashid/historys` return **501**
with a list of alternatives — not 404, because the path exists and we chose not
to serve it. Those are the endpoints upstream bills for.

### English

`GET /brief` and `GET /brief/:date` — the morning reading of up to five boards
(Weibo, Douyin, Baidu, Zhihu, Bilibili), twenty items each, with `title_en` and
a one-sentence `gloss`. Written once a day at 09:10 China time by a local job;
the Worker only reads KV and never calls a model. Translating on demand would
put an uncappable bill behind a public endpoint.

`/brief` without a date returns the **newest** brief, not today's, and says how
old it is in `age_days`. Asking for today would 404 for the nine hours when an
American reader is awake.

A board that failed to fetch that morning is simply absent — five is a maximum,
not a promise. On 2026-12-03 it returned four.

### Housekeeping

| Path | Purpose |
|---|---|
| `GET /` | Human-readable endpoint list. |
| `GET /health` | Liveness. Points at `/v1/categories` rather than hardcoding a board count. |
| `GET /wh/stats` | Webhook push counts and spend per day. |
| `POST /wh/:secret` | Webhook receiver. |

## How data gets here

```
upstream webhook ──► Cache API ─┐
                                ├──► Worker reads: webhook wins, snapshot is the floor
local cron ──► KV (snapshot) ───┘
rebang scrape ──► KV (same shard)
```

`source` in every response says which one answered. Cache API is per-colo, so
two readers asking at the same moment may see different ages. That is acceptable
for something that is not a tick-by-tick feed, and `generated_at` makes it
visible rather than hidden.

## Develop

```bash
npx wrangler dev --port 8787 --local
curl 'http://localhost:8787/v1/categories'
```

## Deploy

```bash
cd worker
npx wrangler deploy
```

Needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the environment.
Deployment takes effect in 3–5 seconds; KV has regional read caching, so a fresh
write may not be visible immediately — wait, do not retry.

## What this layer deliberately does not do

- **Spend money.** No upstream key, no forwarding, no per-request billing.
- **Rank by heat.** Boards come back in the platform's original order. Re-sorting
  would be inventing a judgement the platform did not make.
- **Translate on request.** Only the morning brief is translated, and it is
  pre-computed.
- **Serve fresh data for boards outside the 34.** Those return 404. A stale
  answer would be worse than none.
