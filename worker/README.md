# hotlens-api

`api.hotlens.ai` — a curated, snapshot-backed view of China's trending boards,
free to call, no key required.

Public requests read existing snapshots. Only scheduled collection uses the upstream secret. See the [operating guide](../docs/08-项目总览与运维手册.md) for costs and the [public API guide](../docs/04-接口兼容层.md) for examples.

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
| `GET /nodes?p=N` | The HotLens catalogue, up to 100 boards per page. |
| `GET /nodes/:hashid` | One board, upstream field names. Check body error and status even on HTTP 200. `?lang=en` adds an `en` block. |

`/search`, `/hot`, `/calendar/*` and `/nodes/:hashid/historys` return **501**
with a list of alternatives — not 404, because the path exists and we chose not
to serve it. Those are the endpoints upstream bills for.

### English

Use `GET /brief` for the latest available edition or `GET /brief/:date` for a specific day. Compare `date` with the requested day, even when `age_days` is absent. Each board can have a different capture time. Missing capture times remain unknown.

Use the returned `story_json_url` to cite a single record with its original title, translation and any correction. See the [OpenAPI description](../site/openapi.json). Subscribe via `/brief.xml` for editions or `/headlines.xml` for board previews. The Worker reads precomputed translations from KV.

### Housekeeping

| Path | Purpose |
|---|---|
| `GET /` | Human-readable endpoint list. |
| `GET /health` | Liveness. Points at `/v1/categories` rather than hardcoding a board count. |
| `GET /wh/stats` | Daily stored delivery counts and estimated costs. |
| `POST /wh/:secret` | Webhook receiver. |

## How data gets here

As of 2026-12-15 the Worker schedules collection at 00:00 and 12:00 UTC.
The 31 API boards use cloud snapshots. A Durable Object coordinates the three
browser boards. Local snapshot jobs and the webhook receiver remain in place
during verification. R2 holds history and current data. Reads choose the newest
valid source per board. See the [runbook](../docs/ops-cloud-mac-runbook.md).

## Develop

Run these commands from the repository root. Start the server in a separate terminal.

```bash
npx wrangler dev --config worker/wrangler.toml --port 8787 --local
curl 'http://localhost:8787/v1/categories'
```

## Deploy

```bash
cd worker
npx wrangler deploy
```

Needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the environment.
Verify the deployment ID and public response. KV reads may briefly return an earlier version. Check the write receipt before retrying.

## What this layer deliberately does not do

- **Forward public requests to metered services.** Paid reads are scheduled separately.
- **Rank by heat.** Boards come back in the platform's original order. Re-sorting
  would be inventing a judgement the platform did not make.
- **Translate on request.** Only the morning brief is translated, and it is
  pre-computed.
- **Serve fresh data for boards outside the 34.** Unknown IDs return a native 404 or an error in the compatibility response.


### Daily English edition

The separate [scheduled publisher](src/daily-brief.ts) uses [its own configuration](wrangler.brief.toml). It reads the archived morning capture at 01:10 UTC, stages a complete candidate in R2 and publishes the dated edition to KV. The public API has no model secret. Check the [publisher runbook](../docs/ops-cloud-mac-runbook.md#英文简报独立运行) before changing schedules.
