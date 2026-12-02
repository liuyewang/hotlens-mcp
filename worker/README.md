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
