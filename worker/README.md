# hotlens-api

`api.hotlens.ai` — the same API as `api.tophubdata.com`, on a different domain.

Nothing is renamed. The paths, query parameters, response fields and error
codes are the upstream ones, so existing code that follows
[the upstream documentation](https://www.tophubdata.com/documentation.md) works
after changing one string:

```diff
- https://api.tophubdata.com/nodes?p=1
+ https://api.hotlens.ai/nodes?p=1
```

## Endpoints

| Path | Cache | Credits |
|---|---|---|
| `GET /nodes?p=` | 7 days | free upstream |
| `GET /nodes/:hashid` | 5 min | 1 per uncached fetch |
| `GET /nodes/:hashid/historys?date=` | 7 days | 15 |
| `GET /search?q=&hashid=&p=` | none | 1 |
| `GET /hot?date=` | 1 hour | 5 |
| `GET /calendar/events?day\|week\|month=` | 1 day | 20 / 100 / 300 |

`GET /` lists them with a machine-readable description. `GET /health` is a
liveness probe.

## What this layer does not do

- **It holds no key.** Whatever you send in `Authorization` is forwarded
  unchanged. Credits come out of your balance, not ours.
- **It does not share cache across callers.** The cache key includes a
  fingerprint of your key, so one person's fetch never serves another's request.
  Without that, a valid key would fill the cache and everyone else would read it
  for free.
- **It does not cache failures.** A refusal arrives as HTTP 200 with
  `error: true`; caching that would pin a bad key in place for a week.

## Why this exists at all

The upstream documentation says plainly: do not call the API from a client,
call it from your own server. A Worker is a server with a stable egress IP,
which is what that instruction asks for. It also absorbs the pagination cost of
`/nodes` — 40 requests to enumerate every board — so a client that restarts
does not pay for the catalogue again.

## Develop

```bash
npx wrangler dev --port 8787 --local
curl 'http://localhost:8787/nodes?p=1' -H "Authorization: $KEY"
```

## Deploy

```bash
CLOUDFLARE_API_TOKEN=... npx wrangler deploy
```

---

## The English layer

Everything above is a proxy. It makes the API reachable from a domain you control; it does not make
it readable. Two additions do that, and nothing else changes.

### `GET /brief` and `GET /brief/:date`

Today's English reading of five boards — Weibo, Douyin, Baidu, Zhihu, Bilibili — twenty items each,
with `title_en` and a one-sentence `gloss`. **No key.** It is our reading of the day, not a copy of
the platforms' content, so it ships without the Chinese originals and without the originals' billing.

`/brief` with no date returns the **newest** brief, not today's. Asking for today would 404 for nine
hours every day — the brief is written at 09:10 China time, and that window is exactly when an
American reader is awake. When it falls back, the response says so with `age_days`.

Written once a day by `node dist/archive/cli.js`, which pushes to KV as `brief:YYYY-MM-DD`. The
Worker reads KV and never calls a model: translating on demand would put an uncappable bill behind a
public endpoint.

### `GET /nodes/:hashid?lang=en`

The upstream response, unchanged, plus an `en` block. A client that never asks for `lang=en` sees a
byte-identical response.

```json
{
  "error": false,
  "data": [ ...upstream items... ],
  "en": {
    "available": true,
    "platform": "zhihu",
    "brief_date": "2026-12-02",
    "generated_at": "2026-12-02T09:19:29.363Z",
    "source": "morning capture, not the items above",
    "note": "Translated from that morning's capture of this board, so it will not line up one-for-one with the live items in `data`.",
    "items": [{ "rank": 1, "title": "...", "title_en": "...", "gloss": "..." }]
  }
}
```

`note` exists because the two halves really are different reads: `data` is live, `en` is from the
morning. Presenting them as one list would invent an alignment that is not there.

An unknown board, or one outside the five, gets `available: false` with the reason — not a 404, so a
client that asked for English still receives the data it paid for.
