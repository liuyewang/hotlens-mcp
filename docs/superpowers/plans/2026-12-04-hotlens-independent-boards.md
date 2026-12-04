# HotLens Independent `/boards` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the approved independent `/boards` browsing experience with truthful optional snapshot fields, no-login interactions, a stable English `#brief`, minimal third-party image exposure, and reversible Pages deployment.

**Architecture:** A pure Node parser enriches the existing Xiaohongshu collection without another page visit; Worker and MCP snapshot types remain backward-compatible pass-throughs. A generated public manifest combines the existing registry and display metadata, while dependency-free ES modules render `/boards` from existing category snapshots. The existing Brief module is untouched, and Pages can be rolled back independently of additive snapshot fields.

**Tech Stack:** Node.js >=18, native ESM, TypeScript, `node:test` via `tsx`, static HTML/CSS/JavaScript, existing ego-browser runtime for collection, Cloudflare Pages, existing Worker/R2 read path, Git `main` only.

## Global Constraints

- Approved specification: `docs/superpowers/specs/2026-12-04-hotlens-independent-boards-design.md`, design commit `e17d0e6`; do not begin these tasks until the user approves this implementation plan.
- Execute serially on `main` with the user's established subagent-driven task/review workflow; no feature branch, worktree, parallel commit queue, npm release, or Worker deployment is introduced by this plan.
- Never modify, move, stage, upload, or delete `/Users/guan/Documents/ChatGPT/热榜2英文MCP/海外用户体验报告-2026-12-03.md`; its baseline SHA-256 is `76667a28de154742ea24ec2b4b7d9fd54cf5c1ec26af0bbea2baf95ddc6bc629`.
- `site/brief.js`, `/brief` response behavior, Brief platform hierarchy, English `title_en`/`gloss`, AI caveat, generated time, original links, and 36-hour stale rule remain unchanged.
- No accounts, server-side search, cross-device favorites, likes/comments backend, fake pagination, automatic translation, generated covers, estimated counters, zero-filled durations, or reference-site data in HotLens responses.
- Item additions are optional `published_at`, `duration_sec`, and `interactions.{views,likes,comments,saves}`; retain existing `rank/title/url/extra/description/thumbnail/source_fetched_at` semantics.
- Douyin/Bilibili receive no new scrape requests; absent duration, interactions, or Published remain absent.
- UI chrome is English; original titles and original platform links remain unchanged. Public UI and manifest never expose aggregator brands, source enums, collection targets, delivery/ledger fields, account identifiers, or internal paths.
- Use `createElement`/`textContent`, safe URL parsing, per-host CSP image allowlist, lazy images, `referrerpolicy="no-referrer"`, and no third-party scripts, analytics, fonts, or share SDKs.
- Node assertions and DOM fakes are non-visual evidence only. Real browser layout, physical mobile devices, OS share sheets, clipboard permission, and screen readers are reported as **未验证** unless actually exercised.
- Historical npm `0.10.0` pinned smoke remains **NOT MET**; never rewrite it as passed. npm `0.10.1` is the passing published baseline, and this plan does not publish a new package.
- Commit one tested deliverable at a time. Never stage the protected report with `git add -A`, `git add .`, or a broad glob.

---

## File Structure

| File | Responsibility |
|---|---|
| `ops/lib/xhs-item.mjs` | Decode same-page RSC items; map truthful optional fields; no network or DOM state |
| `ops/ego/fetch-rebang.js` | Reuse the existing page visit and join DOM rows to RSC rows by canonical URL |
| `ops/ego/rebang-targets.json` | Existing targets; optional validated Xiaohongshu image base only when Task 1 passes |
| `ops/install.sh` | Copy the new parser into the existing runtime directory |
| `worker/src/index.ts` | Optional `RawItem` type only; runtime serialization stays unchanged |
| `scripts/sync-registry.mjs` / `src/sources/freeTier.ts` | Generate matching optional MCP `SnapshotItem` types |
| `scripts/lib/boards-manifest.mjs` | Pure manifest builder from existing registry and display metadata |
| `scripts/boards-meta.json` | Existing labels plus per-hashid `display_kind` and `ranked` |
| `scripts/gen-boards.mjs` / `site/boards-manifest.json` | Generate/check the public manifest alongside existing board tables |
| `site/js/boards-api.js` | Fetch/abort, safe URL handling, normalization, filtering, and freshness semantics |
| `site/js/boards-view.js` | Safe DOM rendering, card variants, expand, filters, and 12-item windows |
| `site/js/boards.js` | Page controller, request cancellation, URL state, and retry |
| `site/js/boards-share.js` | System share → clipboard → selection/manual-link chain |
| `site/js/boards-storage.js` | Versioned local favorites with in-memory fallback |
| `site/boards.html` / `site/boards.css` | Independent accessible page and responsive layout |
| `site/index.html` / `site/_headers` / `site/sitemap.xml` | Entry links, isolated `/boards` CSP, and discovery |
| `test/*boards*.mjs`, `test/xhs-collection.test.mjs` | Pure, contract, DOM-fake, security, and regression evidence |
| `docs/reports/HotLens-boards-*-2026-12-04.md` | Data-gate and final acceptance evidence, including explicit unverified items |

## Dependency Order

```text
Task 1 data gate + RSC extractor
  └─ Task 2 Xiaohongshu mapping (image branch conditional only on Task 1)
      └─ Task 3 Worker/MCP optional-field contracts
          └─ Task 4 generated public manifest
              └─ Task 5 /boards data layer
                  └─ Task 6 page/layout/core controls
                      └─ Task 7 share/local favorites
                          └─ Task 8 Brief entry/CSP/privacy regression
                              └─ Task 9 docs + full automated regression
                                  └─ Task 10 independent pre-deploy review
                                      └─ Task 11 staged snapshot + push + Pages deploy
                                          └─ Task 12 browser/manual-gap acceptance + final review/report
```

### Task 1: Decode Xiaohongshu RSC and Run the Real Image URL Data Gate

**Files:**
- Create: `ops/lib/xhs-item.mjs`
- Create: `test/xhs-collection.test.mjs`
- Create: `test/fixtures/xhs-items.json`
- Create: `docs/reports/HotLens-boards-data-gate-2026-12-04.md`

**Interfaces:**
- Consumes: existing target URL in `ops/ego/rebang-targets.json` with `key === "xiaohongshu"`; no credentials and no snapshot writes.
- Produces: `extractXhsItems(html:string):Array<object>` and `resolveXhsImageUrl(imageSrc:unknown, baseUrl:string):string|undefined`; Task 2 consumes both. Produces a report containing a Boolean `IMAGE_ENABLED` value and an `IMAGE_HOSTS` JSON array of validated hosts.

- [ ] **Step 1: Write the failing RSC extractor tests**

Use a video, a non-video, and an unrelated `items` array. Build the escaped Next.js chunk with `JSON.stringify`, so the test exercises the same escaping seen in the real response:

```js
import assert from "node:assert/strict";
import test from "node:test";
import { extractXhsItems, resolveXhsImageUrl } from "../ops/lib/xhs-item.mjs";

const video = {
  itemKey: "video-1", title: "Video", href: "https://www.xiaohongshu.com/explore/video-1",
  imageSrc: "media/v2/video.webp", desc: "", isVideo: true,
  extraInfo: { publish_timestamp: 1796034641, icon_counts: { like: "3.6万", star: "3763", comment: "3527", view: "1131万" }, image_overlays: [{ position: "bottom_right", text: "01:00" }] },
};
const image = { ...video, itemKey: "image-1", title: "Image", href: "https://www.xiaohongshu.com/explore/image-1", isVideo: false, imageSrc: "media/v2/image.webp", extraInfo: { publish_timestamp: 1796034642, icon_counts: {}, image_overlays: [] } };

test("extracts only Xiaohongshu item arrays from escaped RSC chunks", () => {
  const chunk = `${JSON.stringify({ items: [{ unrelated: true }] }).slice(1, -1)} ${JSON.stringify({ items: [video, image] }).slice(1, -1)}`;
  const html = `<script>self.__next_f.push([1,${JSON.stringify(chunk)}])</script>`;
  assert.deepEqual(extractXhsItems(html).map((item) => item.itemKey), ["video-1", "image-1"]);
});

test("resolves only complete HTTPS image candidates", () => {
  assert.equal(resolveXhsImageUrl("media/v2/a.webp", "https://source.example/ent?tab=xhs"), "https://source.example/media/v2/a.webp");
  assert.equal(resolveXhsImageUrl("http://cdn.example/a.webp", "https://source.example/"), undefined);
  assert.equal(resolveXhsImageUrl("javascript:alert(1)", "https://source.example/"), undefined);
});
```

- [ ] **Step 2: Run RED before implementing the module**

Run:

```bash
node --import tsx --test test/xhs-collection.test.mjs
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `ops/lib/xhs-item.mjs`; this is the intended missing-module RED.

- [ ] **Step 3: Implement balanced-array extraction and safe URL resolution**

Decode each `self.__next_f.push([1,...])` string literal, locate every `"items":[`, and scan with string/escape awareness rather than a nested-object regex:

```js
function arraysAfterItems(text) {
  const arrays = [];
  let marker = text.indexOf('"items":[');
  while (marker >= 0) {
    const start = text.indexOf("[", marker);
    let depth = 0, inString = false, escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const char = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === "[") depth += 1;
      else if (char === "]" && --depth === 0) {
        arrays.push(text.slice(start, i + 1));
        marker = i;
        break;
      }
    }
    marker = text.indexOf('"items":[', marker + 9);
  }
  return arrays;
}

export function extractXhsItems(html) {
  if (typeof html !== "string") return [];
  const found = [];
  for (const match of html.matchAll(/self\.__next_f\.push\(\[1,("(?:\\.|[^"\\])*")\]\)<\/script>/g)) {
    let decoded;
    try { decoded = JSON.parse(match[1]); } catch { continue; }
    for (const arrayText of arraysAfterItems(decoded)) {
      try {
        const items = JSON.parse(arrayText);
        if (Array.isArray(items) && items.every((item) => item?.itemKey && item?.href)) found.push(...items);
      } catch { /* unrelated or incomplete RSC chunk */ }
    }
  }
  return found;
}

export function resolveXhsImageUrl(imageSrc, baseUrl) {
  if (typeof imageSrc !== "string" || !imageSrc.trim()) return undefined;
  try {
    const url = new URL(imageSrc.trim(), baseUrl);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}
```

- [ ] **Step 4: Run GREEN and save the two raw fixtures**

Run:

```bash
node --import tsx --test test/xhs-collection.test.mjs
```

Expected: 2/2 PASS. Save `video` and `image` as a two-element JSON array in `test/fixtures/xhs-items.json`; Task 2 adds malformed cases without changing these valid baseline rows.

- [ ] **Step 5: Execute the read-only full-URL gate before enabling any image code**

Use a temporary directory, the actual configured target, and no R2/KV upload. Select one video and one non-video when both exist; otherwise select two distinct available items. Require at least two checked URLs, HTTPS, a successful GET, final `Content-Type: image/*`, and no HTML error/login response:

```bash
GATE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/hotlens-xhs-gate.XXXXXX")"
TARGET_URL="$(node -e 'const t=require("./ops/ego/rebang-targets.json").find(x=>x.key==="xiaohongshu");process.stdout.write(t.url)')"
curl -fsSL --max-time 45 "$TARGET_URL" \
  -H "User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0 Safari/537.36" \
  -o "$GATE_DIR/xhs.html"
GATE_DIR="$GATE_DIR" TARGET_URL="$TARGET_URL" node --input-type=module <<'NODE'
import { readFileSync, writeFileSync } from "node:fs";
import { extractXhsItems, resolveXhsImageUrl } from "./ops/lib/xhs-item.mjs";
const items = extractXhsItems(readFileSync(`${process.env.GATE_DIR}/xhs.html`, "utf8"));
const video = items.find((item) => item.isVideo === true);
const image = items.find((item) => item.isVideo !== true);
const preferred = [video, image].filter(Boolean);
const selected = [...new Set([...preferred, ...items])].slice(0, 2);
const checks = [];
for (const item of selected) {
  const candidate = resolveXhsImageUrl(item.imageSrc, process.env.TARGET_URL);
  const result = { itemKey: item.itemKey, isVideo: item.isVideo === true, candidate };
  try {
    if (!candidate) throw new Error("No complete HTTPS candidate");
    const response = await fetch(candidate, { redirect: "follow", signal: AbortSignal.timeout(20000), headers: { accept: "image/avif,image/webp,image/*,*/*;q=0.8" } });
    result.status = response.status;
    result.contentType = response.headers.get("content-type") ?? "";
    result.finalUrl = response.url;
    result.finalHttps = new URL(response.url).protocol === "https:";
    result.ok = response.ok && result.finalHttps && /^image\//i.test(result.contentType);
    await response.body?.cancel();
  } catch (error) { result.ok = false; result.error = String(error); }
  checks.push(result);
}
const pass = checks.length >= 2 && checks.every((check) => check.ok);
const hosts = [...new Set(checks.filter((check) => check.ok).map((check) => new URL(check.finalUrl).hostname))].sort();
writeFileSync(`${process.env.GATE_DIR}/result.json`, JSON.stringify({ pass, checkedAt: new Date().toISOString(), hosts, checks }, null, 2));
writeFileSync("/tmp/hotlens-xhs-gate-result.json", JSON.stringify({ pass, checkedAt: new Date().toISOString(), hosts, checks }, null, 2));
console.log(JSON.stringify({ pass, hosts, checks: checks.map(({ itemKey, isVideo, ok, status, contentType, candidate, finalUrl, error }) => ({ itemKey, isVideo, ok, status, contentType, candidate, finalUrl, error })) }, null, 2));
if (items.length < 2) process.exitCode = 2;
NODE
```

Expected: a concrete `pass` value and real status/content-type evidence. Do not infer a CDN base from the reference site's appearance. If this command cannot obtain two samples or any check fails, record `IMAGE_ENABLED=false`; this does **not** fail or delay Tasks 2–12 for text, interactions, Published, or duration.

- [ ] **Step 6: Write and commit the gate result**

In the report record command, timestamp, sample count, video/non-video coverage, candidate and final hosts, status/content-type, and pass/fail. Redact query strings from published URLs. Generate the final two report lines directly from the actual gate output:

```bash
node --input-type=module <<'NODE'
import { readFileSync } from "node:fs";
const result = JSON.parse(readFileSync("/tmp/hotlens-xhs-gate-result.json", "utf8"));
console.log(`IMAGE_ENABLED=${result.pass}`);
console.log(`IMAGE_HOSTS=${JSON.stringify(result.hosts)}`);
NODE
```

Copy those exact two generated lines into the report; do not replace them with sample hosts. Commit only this task's files:

```bash
git add ops/lib/xhs-item.mjs test/xhs-collection.test.mjs test/fixtures/xhs-items.json docs/reports/HotLens-boards-data-gate-2026-12-04.md
git commit -m "test: gate Xiaohongshu images on real CDN responses"
```

### Task 2: Map Truthful Xiaohongshu Fields into the Existing Collector

**Files:**
- Modify: `ops/lib/xhs-item.mjs`
- Modify: `ops/ego/fetch-rebang.js`
- Modify: `ops/ego/rebang-targets.json` only if Task 1 reports `IMAGE_ENABLED=true`
- Modify: `ops/install.sh`
- Modify: `test/xhs-collection.test.mjs`
- Modify: `test/data-contract.test.ts`

**Interfaces:**
- Consumes: Task 1 `extractXhsItems`, `resolveXhsImageUrl`, and gate result.
- Produces: `parseDurationSeconds(value:unknown):number|undefined` and `mapXhsItem(raw:object, options?:{imageBase?:string}):{description?:string,published_at?:string,duration_sec?:number,interactions?:object,thumbnail?:string}`.

- [ ] **Step 1: Add failing mapping and last-good tests**

Append malformed timestamp, empty counters, non-video overlay, bad duration, disabled image gate, and last-good preservation cases:

```js
import { mapXhsItem, parseDurationSeconds } from "../ops/lib/xhs-item.mjs";

test("maps original counters, Published, video duration, and no fabricated fields", () => {
  const mapped = mapXhsItem(video, { imageBase: "https://source.example/" });
  assert.equal(mapped.published_at, new Date(1796034641 * 1000).toISOString());
  assert.equal(mapped.duration_sec, 60);
  assert.deepEqual(mapped.interactions, { likes: "3.6万", saves: "3763", comments: "3527", views: "1131万" });
  assert.equal(mapped.thumbnail, "https://source.example/media/v2/video.webp");
});

test("image-gate failure disables only thumbnail", () => {
  const mapped = mapXhsItem(video);
  assert.equal("thumbnail" in mapped, false);
  assert.equal(mapped.duration_sec, 60);
  assert.equal(mapped.interactions.views, "1131万");
});

test("non-video and invalid values are omitted, never zero-filled", () => {
  assert.equal("duration_sec" in mapXhsItem(image), false);
  assert.equal(parseDurationSeconds("00:00"), undefined);
  assert.equal(parseDurationSeconds("1:99"), undefined);
  assert.equal(parseDurationSeconds("1:02:03"), 3723);
  assert.equal("published_at" in mapXhsItem({ ...video, extraInfo: { publish_timestamp: "bad" } }), false);
});
```

In `test/data-contract.test.ts`, add a successful candidate item containing all optional fields, call `reconcileBoard`, and assert `deepEqual(merged.items[0], candidate.items[0])`; then repeat a failed collection against that previous board and assert the original `source_fetched_at` and optional fields survive.

- [ ] **Step 2: Run targeted RED**

Run:

```bash
node --import tsx --test test/xhs-collection.test.mjs test/data-contract.test.ts
```

Expected: FAIL because `mapXhsItem`/`parseDurationSeconds` are not exported; the existing last-good test should remain green.

- [ ] **Step 3: Implement pure optional-field mapping**

```js
const clean = (value) => typeof value === "string" ? value.trim() : "";

export function parseDurationSeconds(value) {
  const text = clean(value);
  const parts = text.split(":");
  if (![2, 3].includes(parts.length) || parts.some((part) => !/^\d+$/.test(part))) return undefined;
  const numbers = parts.map(Number);
  const seconds = numbers.at(-1), minutes = numbers.at(-2);
  if (seconds >= 60 || (parts.length === 3 && minutes >= 60)) return undefined;
  const total = parts.length === 2 ? minutes * 60 + seconds : numbers[0] * 3600 + minutes * 60 + seconds;
  return Number.isSafeInteger(total) && total > 0 ? total : undefined;
}

export function mapXhsItem(raw, { imageBase = "" } = {}) {
  const counts = raw?.extraInfo?.icon_counts ?? {};
  const entries = [["views", counts.view], ["likes", counts.like], ["comments", counts.comment], ["saves", counts.star]]
    .map(([key, value]) => [key, clean(value)]).filter(([, value]) => value);
  const timestamp = Number(raw?.extraInfo?.publish_timestamp);
  const date = Number.isFinite(timestamp) && timestamp > 0 ? new Date(timestamp * 1000) : null;
  const overlay = raw?.extraInfo?.image_overlays?.find((item) => item?.position === "bottom_right") ?? raw?.extraInfo?.image_overlays?.[0];
  const duration = raw?.isVideo === true ? parseDurationSeconds(overlay?.text) : undefined;
  const thumbnail = imageBase ? resolveXhsImageUrl(raw?.imageSrc, imageBase) : undefined;
  const description = clean(raw?.desc);
  return {
    ...(description ? { description } : {}),
    ...(date && Number.isFinite(date.getTime()) ? { published_at: date.toISOString() } : {}),
    ...(duration ? { duration_sec: duration } : {}),
    ...(entries.length ? { interactions: Object.fromEntries(entries) } : {}),
    ...(thumbnail ? { thumbnail } : {}),
  };
}
```

- [ ] **Step 4: Join same-page RSC data without another visit**

At the top of `ops/ego/fetch-rebang.js`, import the runtime parser through the already used `HOME` variable:

```js
const { extractXhsItems, mapXhsItem } = await import(`file://${HOME}/lib/xhs-item.mjs`);
const canonical = (value) => { try { const url = new URL(value); url.hash = ""; return url.href; } catch { return value; } };
```

Immediately after the existing `page.evaluate` that returns DOM rows, capture the already loaded document only for `kind === "hot"`:

```js
const sourceHtml = t.kind === "hot" ? await page.evaluate(() => document.documentElement.outerHTML) : "";
const sourceByUrl = new Map(extractXhsItems(sourceHtml).map((item) => [canonical(item.href), item]));
```

Inside the existing hot mapping, preserve `hotExtra(r.text)` and spread only a matching raw item's mapped fields. Do not copy fields by array index or title:

```js
const source = sourceByUrl.get(canonical(r.url));
const enriched = source ? mapXhsItem(source, { imageBase: t.imageBase ?? "" }) : {};
return { rank: i + 1, title: r.title, url: r.url, extra, description, ...enriched };
```

If Task 1 passed, add the exact validated candidate base as `imageBase` to the Xiaohongshu target. If it failed, omit `imageBase`. Add `sync_one "lib/xhs-item.mjs"` beside the other library sync lines in `ops/install.sh`.

- [ ] **Step 5: Run GREEN and static runtime-copy checks**

Run:

```bash
node --import tsx --test test/xhs-collection.test.mjs test/data-contract.test.ts
bash -n ops/install.sh
ops/install.sh --dry
```

Expected: tests PASS; shell syntax PASS; dry install lists `lib/xhs-item.mjs` and the collector without writing the runtime. Confirm `git diff -- site/brief.js` is empty.

- [ ] **Step 6: Commit the collector contract**

```bash
git add ops/lib/xhs-item.mjs ops/ego/fetch-rebang.js ops/ego/rebang-targets.json ops/install.sh test/xhs-collection.test.mjs test/data-contract.test.ts
git commit -m "feat: preserve real Xiaohongshu context in snapshots"
```

If Task 1 failed, `ops/ego/rebang-targets.json` has no diff and must not be staged as a changed file.

### Task 3: Prove Worker and MCP Optional-Field Pass-Through

**Files:**
- Modify: `worker/src/index.ts:189-196`
- Modify: `scripts/sync-registry.mjs` `SnapshotItem` template
- Modify generated: `src/sources/freeTier.ts`
- Modify: `test/worker-contract.test.ts`
- Modify: `test/mcp-fallback.test.ts`

**Interfaces:**
- Consumes: Task 2 item shape.
- Produces: identical optional TypeScript fields in `RawItem` and `SnapshotItem`; no route, tool schema, npm version, or `/brief` change.

- [ ] **Step 1: Write failing Worker and MCP snapshot tests**

Add to the Worker fixture an item with `published_at`, `duration_sec`, and all four interaction strings; GET `/v1/boards/KqndgxeLl9` and assert deep equality. Add an MCP `fetchCategorySnapshot` test with an isolated temporary cache and stubbed `globalThis.fetch`:

```ts
const originalFetch = globalThis.fetch;
const cacheDir = temporaryDirectory(t);
process.env.HOTLENS_SNAPSHOT_CACHE_DIR = cacheDir;
t.after(() => { globalThis.fetch = originalFetch; delete process.env.HOTLENS_SNAPSHOT_CACHE_DIR; });
const richItem = { rank: 1, title: "真实标题", url: "https://example.com/story", published_at: "2026-12-03T01:00:00.000Z", duration_sec: 60, interactions: { views: "1131万", likes: "3.6万", comments: "3527", saves: "3763" } };
globalThis.fetch = async () => Response.json({ data: { category: "general", generated_at: "2026-12-03T02:00:00.000Z", attempted: 1, ok: 1, boards: [{ hashid: "L4MdA5ldxD", items: [richItem] }] } });
const { fetchCategorySnapshot } = await import("../src/sources/freeTier.js");
const snapshot = await fetchCategorySnapshot("general");
assert.deepEqual(snapshot.boards[0].items[0], richItem);
```

- [ ] **Step 2: Run RED and generate the matching types**

Run:

```bash
node --import tsx --test test/worker-contract.test.ts test/mcp-fallback.test.ts
```

Expected: the Worker runtime assertion may already pass because objects are transparently returned; TypeScript still fails until the contracts are updated. Record this honestly—do not manufacture a runtime RED. Add this interface block to both the Worker interface and generator template:

```ts
published_at?: string;
duration_sec?: number;
interactions?: {
  views?: string;
  likes?: string;
  comments?: string;
  saves?: string;
};
```

Run `npm run sync:registry`, never hand-edit the generated mirror alone.

- [ ] **Step 3: Run GREEN and compatibility gates**

```bash
node --import tsx --test test/worker-contract.test.ts test/mcp-fallback.test.ts test/data-contract.test.ts
npm run build
npm run typecheck:worker
npm run check:registry
git diff --exit-code e17d0e6 -- site/brief.js
```

Expected: all PASS. `list_hot_topics` output schema is intentionally unchanged under the approved spec; this task proves the MCP snapshot client/types do not strip fields, not a new npm tool release.

- [ ] **Step 4: Commit only the pass-through contracts**

```bash
git add worker/src/index.ts scripts/sync-registry.mjs src/sources/freeTier.ts test/worker-contract.test.ts test/mcp-fallback.test.ts
git commit -m "feat: keep optional item context across snapshot clients"
```

### Task 4: Generate the Public Manifest from Existing Board Metadata

**Files:**
- Create: `scripts/lib/boards-manifest.mjs`
- Modify: `scripts/boards-meta.json`
- Modify: `scripts/gen-boards.mjs`
- Create generated: `site/boards-manifest.json`
- Create: `test/boards-manifest.test.mjs`

**Interfaces:**
- Consumes: `registry/boards.json`, `scripts/boards-meta.json`.
- Produces: `buildBoardsManifest(registry:object, meta:object):object`; manifest board keys exactly `hashid,label,name,domain,categories,display_kind,ranked`, category keys exactly `id,label`.

- [ ] **Step 1: Add the complete presentation map and failing manifest tests**

Add `presentation` beside the existing `boards` map. This table is the implementation source; do not infer kind from titles at runtime:

```json
{
  "KqndgxeLl9":{"display_kind":"news","ranked":true}, "Jb0vmloB1G":{"display_kind":"news","ranked":true},
  "mproPpoq6O":{"display_kind":"news","ranked":true}, "Q1Vd5Ko85R":{"display_kind":"news","ranked":true},
  "KMZd7VOvrO":{"display_kind":"news","ranked":false}, "DpQvNABoNE":{"display_kind":"video","ranked":true},
  "Y2KeDGQdNP":{"display_kind":"general","ranked":false}, "mDOvnyBoEB":{"display_kind":"publication","ranked":true},
  "5VaobgvAj1":{"display_kind":"news","ranked":true}, "Om4ejxvxEN":{"display_kind":"news","ranked":true},
  "4KvxEX0dkx":{"display_kind":"publication","ranked":true}, "yjvQDpjobg":{"display_kind":"commerce","ranked":true},
  "7Gdab3peQy":{"display_kind":"commerce","ranked":false}, "L4MdA5ldxD":{"display_kind":"social","ranked":true},
  "ARe1QZ2e7n":{"display_kind":"commerce","ranked":true}, "x9ozqX7eXb":{"display_kind":"commerce","ranked":false},
  "0MdKam4ow1":{"display_kind":"general","ranked":true}, "X12owXzvNV":{"display_kind":"general","ranked":false},
  "YKd6JOqdaP":{"display_kind":"general","ranked":false}, "Ywv4J0xePa":{"display_kind":"general","ranked":false}, "rYqoXQ8vOD":{"display_kind":"general","ranked":true},
  "rx9ozj7oXb":{"display_kind":"general","ranked":true}, "n3moBVoN5O":{"display_kind":"general","ranked":true},
  "3adqZlMeng":{"display_kind":"news","ranked":false}, "QaqeEaVe9R":{"display_kind":"general","ranked":true}, "VaobJ88oAj":{"display_kind":"general","ranked":false},
  "3QeLX0Ge7k":{"display_kind":"general","ranked":true}, "qndgNRZvLl":{"display_kind":"news","ranked":true},
  "YqoXVNzdOD":{"display_kind":"publication","ranked":false}, "x9oz0gndXb":{"display_kind":"publication","ranked":false},
  "wkvlPjqvz1":{"display_kind":"publication","ranked":false}, "Vaob1JqeAj":{"display_kind":"general","ranked":false},
  "74KvxwokxM":{"display_kind":"video","ranked":true}, "WxPub00001":{"display_kind":"publication","ranked":false}
}
```

Test all 34 IDs exactly, reject missing/stale/duplicate metadata, and forbid internal fields:

```js
const manifest = buildBoardsManifest(registry, meta);
assert.equal(manifest.schema_version, 1);
assert.equal(manifest.boards.length, registry.boards.length);
assert.equal(new Set(manifest.boards.map((board) => board.hashid)).size, 34);
assert.equal(manifest.categories.length, 9);
assert.equal(manifest.boards.find((board) => board.hashid === "L4MdA5ldxD").display_kind, "social");
assert.equal(manifest.boards.find((board) => board.hashid === "WxPub00001").ranked, false);
assert.doesNotMatch(JSON.stringify(manifest), /tophub|rebang|fresh_after|min_items|wait_for|snapshot:/i);
assert.throws(() => buildBoardsManifest(registry, { ...meta, presentation: {} }), /missing presentation/i);
```

- [ ] **Step 2: Run RED, then implement the pure builder**

Run `node --import tsx --test test/boards-manifest.test.mjs`; expected missing-module FAIL. Implement:

```js
const ORDER = ["news", "tech", "ent", "community", "shopping", "finance", "government", "newspaper", "general"];
const KINDS = new Set(["video", "social", "commerce", "news", "publication", "general"]);

export function buildBoardsManifest(registry, meta) {
  const seen = new Set();
  const boards = registry.boards.map((board) => {
    const presentation = meta.presentation?.[board.hashid];
    if (!presentation) throw new Error(`missing presentation: ${board.hashid}`);
    if (!KINDS.has(presentation.display_kind) || typeof presentation.ranked !== "boolean") throw new Error(`invalid presentation: ${board.hashid}`);
    if (seen.has(board.hashid)) throw new Error(`duplicate board: ${board.hashid}`);
    seen.add(board.hashid);
    return { hashid: board.hashid, label: meta.boards[board.hashid], name: board.name, domain: board.domain, categories: board.categories, display_kind: presentation.display_kind, ranked: presentation.ranked };
  });
  const stale = Object.keys(meta.presentation ?? {}).filter((id) => !seen.has(id));
  if (stale.length) throw new Error(`stale presentation: ${stale.join(",")}`);
  return { schema_version: 1, categories: ORDER.map((id) => ({ id, label: meta.verticals[id] })), boards };
}
```

- [ ] **Step 3: Generate and check the manifest without hand edits**

Load `registry/boards.json` in `scripts/gen-boards.mjs`; call `buildBoardsManifest`. In normal mode write `JSON.stringify(manifest, null, 2) + "\n"` to `site/boards-manifest.json`; in `--check` mode compare text and count drift without writing. Keep the existing README/index table generation unchanged.

Run:

```bash
node --import tsx --test test/boards-manifest.test.mjs
node scripts/gen-boards.mjs --from-file /tmp/hotlens-categories.json
node scripts/gen-boards.mjs --check --from-file /tmp/hotlens-categories.json
```

Create `/tmp/hotlens-categories.json` from the local registry before those generator commands:

```bash
node --input-type=module <<'NODE'
import { readFileSync, writeFileSync } from "node:fs";
const registry = JSON.parse(readFileSync("registry/boards.json", "utf8"));
const categories = {};
for (const board of registry.boards) for (const id of board.categories) {
  (categories[id] ??= { en: id, zh: id, boards: [] }).boards.push({ ...board, groups: board.categories });
}
writeFileSync("/tmp/hotlens-categories.json", JSON.stringify({ data: { total: registry.boards.length, categories } }));
NODE
```

Expected: manifest tests PASS; second generator check reports zero drift and does not modify README/index content.

- [ ] **Step 4: Commit the generated public contract**

```bash
git add scripts/lib/boards-manifest.mjs scripts/boards-meta.json scripts/gen-boards.mjs site/boards-manifest.json test/boards-manifest.test.mjs
git commit -m "feat: generate one public board manifest"
```

### Task 5: Implement the `/boards` Fetch, Safety, and Normalization Layer

**Files:**
- Create: `site/js/boards-api.js`
- Create: `test/boards-data.test.mjs`

**Interfaces:**
- Consumes: Task 4 manifest and existing `GET https://api.hotlens.ai/v1/snapshot/:category?boards=50`.
- Produces: `safeHttpsUrl`, `normalizeSnapshot`, `filterItems`, `fetchCategory`, `PAGE_SIZE = 12`, and `SNAPSHOT_BASE`.

- [ ] **Step 1: Write failing safety, time, freshness, filtering, and abort tests**

Use a manifest board and a payload with one rich valid row plus `javascript:`, `data:`, `mailto:`, relative, invalid image, invalid Published, non-video zero duration, and HTML-looking title rows. Core assertions:

```js
const view = normalizeSnapshot(payload, manifest, "ent");
const item = view.boards[0].items[0];
assert.equal(item.title, "<img src=x onerror=alert(1)>");
assert.equal(item.publishedAt, "2026-12-03T01:00:00.000Z");
assert.equal(item.capturedAt, "2026-12-03T02:00:00.000Z");
assert.equal(item.durationSec, 60);
assert.deepEqual(item.interactions, { views: "1131万", likes: "3.6万" });
assert.equal(view.boards[0].items.some((entry) => entry.url.startsWith("javascript:")), false);
assert.equal(filterItems([{ title: "Alpha", description: "Beta" }], "beta").length, 1);
assert.equal(filterItems([{ title: "Alpha", description: "Beta" }], "gamma").length, 0);
```

Add freshness cases: explicit `stale:true` → `stale`; `degraded:true` → `degraded`; valid Captured plus explicit false flags → `fresh`; no time/status → `unknown`. Add a fetch test whose promise rejects on `options.signal` abort and assert `/abort/i`.

- [ ] **Step 2: Run RED and implement safe pure normalization**

Run `node --import tsx --test test/boards-data.test.mjs`; expected missing-module FAIL. Implement these exact boundaries:

```js
export const PAGE_SIZE = 12;
export const SNAPSHOT_BASE = "https://api.hotlens.ai/v1/snapshot";
const text = (value) => typeof value === "string" ? value.trim() : "";
const iso = (value) => { const raw = text(value); return raw && Number.isFinite(Date.parse(raw)) ? new Date(raw).toISOString() : undefined; };

export function safeHttpsUrl(value) {
  try {
    const url = new URL(text(value));
    return url.protocol === "https:" && url.hostname && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

export function filterItems(items, query) {
  const needle = text(query).toLocaleLowerCase();
  if (!needle) return items;
  return items.filter((item) => `${item.title} ${item.description ?? ""} ${item.platform ?? ""}`.toLocaleLowerCase().includes(needle));
}
```

`normalizeSnapshot` must join only by hashid, skip invalid title/content URL rows, ignore `rank` for `ranked:false`, use array position only for `ranked:true`, preserve original interaction strings, and never assign Captured from Published. Treat thumbnail as a safe HTTPS candidate; the Task 8 CSP is the enforcing host allowlist and image failure remains a normal no-image state.

- [ ] **Step 3: Implement combined timeout/external cancellation**

```js
export async function fetchCategory(category, { fetchImpl = globalThis.fetch, timeoutMs = 10000, signal } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("Snapshot request timeout")), timeoutMs);
  try {
    const response = await fetchImpl(`${SNAPSHOT_BASE}/${encodeURIComponent(category)}?boards=50`, { headers: { accept: "application/json" }, signal: controller.signal });
    if (!response.ok) throw new Error(`Snapshot request failed: HTTP ${response.status}`);
    return await response.json();
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
}
```

The controller in Task 6 calls `normalizeSnapshot` after this fetch, keeping transport and manifest normalization independently testable.

- [ ] **Step 4: Run GREEN and commit**

```bash
node --import tsx --test test/boards-data.test.mjs test/boards-manifest.test.mjs
```

Expected: all PASS, including malicious schemes, time separation, stale/unknown, and abort. Then:

```bash
git add site/js/boards-api.js test/boards-data.test.mjs
git commit -m "feat: normalize board snapshots without inventing fields"
```

### Task 6: Build the Independent Page, Responsive Cards, and Core Controls

**Files:**
- Create: `site/boards.html`
- Create: `site/boards.css`
- Create: `site/js/boards-view.js`
- Create: `site/js/boards.js`
- Create: `test/helpers/fake-dom.mjs`
- Create: `test/site-boards.test.mjs`

**Interfaces:**
- Consumes: `PAGE_SIZE`, `fetchCategory`, `normalizeSnapshot`, `filterItems`, and Task 4 manifest.
- Produces: `visibleItems(items, query, count)`, `renderBoard`, `renderStatus`, and a mounted `/boards` controller. Task 7 adds `shareOrCopy` and favorites handlers without changing data normalization.

- [ ] **Step 1: Write failing static, pure-state, and DOM-fake tests**

Test the exact page shell and behavior:

```js
assert.match(html, /<link rel="stylesheet" href="\/boards\.css">/);
assert.match(html, /<script type="module" src="\/js\/boards\.js"><\/script>/);
assert.match(html, /id="board-search" type="search"/);
assert.match(html, /id="board-status" role="status" aria-live="polite"/);
assert.match(html, /id="load-more"/);
assert.match(html, /<noscript>[\s\S]*https:\/\/api\.hotlens\.ai\/v1\/snapshot\/ent/);
assert.equal(visibleItems(Array.from({ length: 30 }, (_, i) => ({ title: `Item ${i}` })), "", 12).length, 12);
assert.equal(visibleItems(Array.from({ length: 30 }, (_, i) => ({ title: `Item ${i}` })), "", 24).length, 24);
```

With `FakeElement`, assert a rich media card has lazy/no-referrer/empty-alt image, real rank and `01:00`; an image card has no duration; a row without description has no Expand; a non-ranked publication has no number; a malicious title appears only in `textContent`. Fire `error` on the image and assert it is removed while the original title link remains. Assert chips are `button` with `aria-pressed`, Expand uses `aria-expanded`/`aria-controls`, and no module contains `innerHTML`.

- [ ] **Step 2: Run RED before creating the page**

```bash
node --import tsx --test test/site-boards.test.mjs
```

Expected: FAIL because `site/boards.html` and `site/js/boards-view.js` do not exist.

- [ ] **Step 3: Create the semantic static shell and responsive CSS**

`site/boards.html` contains a canonical `/boards` link, English title/description, a `Daily English brief` link to `/#brief`, labelled category/platform regions, search, Favorites button, current board heading/meta, live status, list, Load more, Retry/raw-API area, and noscript API/Brief links. Load only local CSS and the module entry.

CSS requirements are concrete:

```css
.board-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 18px; }
.board-card { min-width: 0; }
.board-card button, .chip, .board-actions a { min-height: 44px; min-width: 44px; }
.board-media { aspect-ratio: 16 / 9; object-fit: cover; width: 100%; }
button:focus-visible, a:focus-visible, input:focus-visible { outline: 3px solid #6ee7b7; outline-offset: 3px; }
@media (max-width: 1099px) { .board-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 719px) {
  .board-grid { grid-template-columns: 1fr; }
  .chip-row { overflow-x: auto; }
  .board-search { width: 100%; }
  .board-card.media { display: grid; grid-template-columns: 112px minmax(0, 1fr); }
  .board-media { width: 112px; height: 84px; aspect-ratio: auto; }
}
```

Use text colors with measured contrast >=4.5:1 in the test helper; no visual-pass claim comes from CSS inspection.

- [ ] **Step 4: Implement safe cards and 12-item controls**

```js
export function visibleItems(items, query, count) {
  return filterItems(items, query).slice(0, Math.max(PAGE_SIZE, count));
}

function setText(documentImpl, tag, className, value) {
  const element = documentImpl.createElement(tag);
  element.className = className;
  element.textContent = value;
  return element;
}
```

`renderBoard` creates title anchors with safe original HTTPS URLs, `target="_blank"`, `rel="noopener noreferrer"`; images use `loading="lazy"`, `referrerpolicy="no-referrer"`, `alt=""`, fixed dimensions, and an `error` listener that removes only the image. Omit Expand without description, duration without a positive real value, interactions without real strings, and rank for non-ranked boards. Expand toggles `hidden` and `aria-expanded` on click and keyboard-native button activation.

`site/js/boards.js` keeps `category`, `boardHash`, `query`, `visibleCount`, `favoritesOnly`, `boards`, `status`, and `error`. Category load aborts the previous controller; platform selection reuses loaded boards; all three filter controls reset `visibleCount` to 12. Ignore `AbortError` from superseded requests. `history.replaceState` stores only `category` and `board`; Load more adds 12 and hides itself at the filtered end.

- [ ] **Step 5: Implement loading, empty, error, stale, and image-failure states**

Loading disables relevant controls and shows no demo rows. Empty board shows `No items in this snapshot`; empty search shows `No results in this board` and a reset button. Errors show the concrete message, Retry, and the raw category API. Never replace a failed category with the prior category's rows. Board meta maps only to `Fresh`, `Stale`, `Degraded`, or `Freshness unknown` and displays a valid `Captured` ISO timestamp separately from the item's `Published` ISO timestamp.

- [ ] **Step 6: Run GREEN and commit**

```bash
node --import tsx --test test/site-boards.test.mjs test/boards-data.test.mjs
```

Expected: all PASS as non-visual/DOM-fake evidence. Do not claim responsive layout or screen-reader verification. Commit:

```bash
git add site/boards.html site/boards.css site/js/boards-view.js site/js/boards.js test/helpers/fake-dom.mjs test/site-boards.test.mjs
git commit -m "feat: add independent board browsing and truthful card states"
```

### Task 7: Add Share/Copy Fallbacks and Browser-Local Favorites

**Files:**
- Create: `site/js/boards-share.js`
- Create: `site/js/boards-storage.js`
- Modify: `site/js/boards-view.js`
- Modify: `site/js/boards.js`
- Create: `test/boards-share.test.mjs`
- Create: `test/boards-storage.test.mjs`

**Interfaces:**
- Consumes: normalized item/card handlers from Task 6.
- Produces: `shareOrCopy(item, deps):Promise<"shared"|"copied"|"selected"|"manual"|"cancelled">`; `createFavoritesStore(deps)` with `list/has/toggle/clear/persistent`; storage key `hotlens.boards.favorites.v1`.

- [ ] **Step 1: Write the complete failing fallback-chain tests**

```js
const cancelled = await shareOrCopy(item, { navigatorImpl: { share: async () => { throw Object.assign(new Error("cancel"), { name: "AbortError" }); }, clipboard: { writeText: async () => { throw new Error("must not copy"); } } }, statusElement, fallbackRoot });
assert.equal(cancelled, "cancelled");
assert.doesNotMatch(statusElement.textContent, /copied/i);

const shared = await shareOrCopy(item, { navigatorImpl: { share: async (data) => { seen = data; } }, statusElement, fallbackRoot });
assert.equal(shared, "shared");
assert.deepEqual(seen, { title: item.title, url: item.url });
```

Add separate tests for share failure → clipboard success; clipboard rejection → Range/Selection; no selection API → visible original URL and `Copy this manually`. Assert every share payload uses the original item URL, never `/boards` or an aggregator URL.

- [ ] **Step 2: Write failing persistence and degradation tests**

Use fake storage whose `getItem` returns valid JSON, corrupt JSON, or throws; whose `setItem` succeeds, throws `QuotaExceededError`, or throws a generic security error. Assert all reads/writes are caught, memory favorites still toggle/list, `persistent === false`, and the status announces `Saved for this session only; browser storage is unavailable.` Verify saved records contain original title/link/platform, item snapshot, `savedAt`, original Captured, and no image binary/account field. Clear requires a stubbed confirmation returning false then true.

- [ ] **Step 3: Run RED, then implement the share chain**

```bash
node --import tsx --test test/boards-share.test.mjs test/boards-storage.test.mjs
```

Expected missing-module FAIL. Implement:

```js
export async function shareOrCopy(item, { navigatorImpl = navigator, statusElement, fallbackRoot, documentImpl = document, selection = globalThis.getSelection?.() } = {}) {
  const announce = (message) => { statusElement.textContent = message; };
  if (navigatorImpl.share) {
    try { await navigatorImpl.share({ title: item.title, url: item.url }); announce("Shared."); return "shared"; }
    catch (error) { if (error?.name === "AbortError") { announce("Share cancelled."); return "cancelled"; } }
  }
  try {
    if (!navigatorImpl.clipboard?.writeText) throw new Error("Clipboard unavailable");
    await navigatorImpl.clipboard.writeText(item.url); announce("Link copied to clipboard."); return "copied";
  } catch {
    fallbackRoot.replaceChildren();
    const code = documentImpl.createElement("code"); code.textContent = item.url;
    const link = documentImpl.createElement("a"); link.href = item.url; link.textContent = item.url; link.target = "_blank"; link.rel = "noopener noreferrer";
    fallbackRoot.append(code, link);
    const range = documentImpl.createRange?.(); const currentSelection = selection ?? globalThis.window?.getSelection?.();
    if (range && currentSelection) {
      range.selectNodeContents(code); currentSelection.removeAllRanges(); currentSelection.addRange(range);
      announce("Automatic copy failed. The link is selected; press Ctrl+C or Command+C."); return "selected";
    }
    announce("Copy this manually: the original link is shown below."); return "manual";
  }
}
```

- [ ] **Step 4: Implement versioned memory-first/localStorage-backed favorites**

Parse only arrays, validate each saved URL with `safeHttpsUrl`, and keep a `Map` as the runtime source of truth. `persistent` starts true only after a successful storage read; any read/write exception sets it false and announces the session-only warning without throwing. `toggle(snapshot)` stamps `savedAt: new Date().toISOString()` only when saving; removal needs no new timestamp. `clear(confirmed)` is a no-op unless `confirmed === true`.

In the controller, Favorites switches to saved snapshots across categories with `Saved on this browser` and the saved time; it never labels them live. Add Save buttons with `aria-pressed`, Share/Copy buttons, and a Clear saved action using an explicit confirmation. Storage failure never blocks load/search/expand/share.

- [ ] **Step 5: Run GREEN and commit**

```bash
node --import tsx --test test/boards-share.test.mjs test/boards-storage.test.mjs test/site-boards.test.mjs
```

Expected: all fallback and storage paths PASS in injected fakes; OS share, real clipboard permission, and persistence in a physical browser remain unverified until Task 12.

```bash
git add site/js/boards-share.js site/js/boards-storage.js site/js/boards-view.js site/js/boards.js test/boards-share.test.mjs test/boards-storage.test.mjs
git commit -m "feat: keep sharing and favorites account-free with explicit fallbacks"
```

### Task 8: Add Brief Entry, Minimal CSP Allowlist, Sitemap, and Privacy Regression

**Files:**
- Modify: `site/index.html` navigation and Brief tail only
- Modify: `site/_headers`
- Modify: `site/sitemap.xml`
- Modify: `test/public-experience.test.mjs`
- Modify: `test/site-brief.test.mjs`
- Modify: `test/site-boards.test.mjs`

**Interfaces:**
- Consumes: Task 1 `IMAGE_HOSTS`, current real Douyin/Bilibili thumbnail hosts, and completed `/boards` page.
- Produces: obvious `/boards` entry, isolated `/boards` CSP, and no change to `site/brief.js` or homepage image policy.

- [ ] **Step 1: Write failing entry/CSP/privacy/Brief-compatibility tests**

Assertions must include:

```js
assert.match(site, /<a class="nav-primary" href="\/boards">Browse boards<\/a>/);
assert.match(site, /href="\/boards"[^>]*>Browse all boards<\/a>/);
assert.match(headers, /\/boards\n[\s\S]*?Content-Security-Policy: default-src 'self'; connect-src 'self' https:\/\/api\.hotlens\.ai; img-src 'self' data:/);
assert.match(headers, /\/boards\n[\s\S]*?script-src 'self'; style-src 'self'/);
assert.doesNotMatch(headers.split("/boards\n")[0], /douyinpic|hdslb/);
assert.doesNotMatch(publicBoardsSource, /tophub|rebang|delivery_id|ledger|snapshot:rebang|ops\/ego/i);
assert.match(sitemap, /<loc>https:\/\/hotlens\.ai\/boards<\/loc>/);
```

Parse the `/boards` CSP `img-src` hosts and compare them to hosts extracted from current public Douyin/Bilibili thumbnails plus Task 1's `IMAGE_HOSTS`; reject `https:`, `*`, and unused hosts. Keep all existing Brief tests unchanged and add `git diff --exit-code e17d0e6 -- site/brief.js` as the contract check.

- [ ] **Step 2: Run RED and extract the exact current image hosts**

```bash
node --import tsx --test test/public-experience.test.mjs test/site-brief.test.mjs test/site-boards.test.mjs
```

Expected: new entry/CSP/sitemap assertions FAIL; existing Brief assertions remain green. Enumerate existing thumbnail hosts with:

```bash
node --input-type=module <<'NODE'
const response = await fetch("https://api.hotlens.ai/v1/snapshot/ent?boards=50");
if (!response.ok) throw new Error(`HTTP ${response.status}`);
const body = await response.json();
const hosts = new Set();
for (const board of body.data.boards) for (const item of board.items) {
  if (board.hashid !== "DpQvNABoNE" && board.hashid !== "74KvxwokxM") continue;
  try { if (item.thumbnail) hosts.add(new URL(item.thumbnail).hostname); } catch {}
}
console.log(JSON.stringify([...hosts].sort()));
NODE
```

Use only printed hosts that also return a successful `image/*` GET. Add Task 1 hosts only when `IMAGE_ENABLED=true`.

- [ ] **Step 3: Add entry links without reordering Brief**

Add `<a class="nav-primary" href="/boards">Browse boards</a>` between Brief and Install. After the existing Brief explanatory hint and before `#brief-status`, add one `Browse all boards` secondary anchor and one sentence explaining original titles, real snapshots, and local favorites. Do not move the curl box, existing hint, status, app, or noscript block.

- [ ] **Step 4: Add the isolated route policy and sitemap entry**

Append a `/boards` block with `X-Content-Type-Options`, referrer/frame/permissions protections matching the site. Generate the CSP from the measured hosts and the gate report, then append the printed policy and cache line verbatim:

```bash
node --input-type=module <<'NODE'
import { readFileSync } from "node:fs";
const report = readFileSync("docs/reports/HotLens-boards-data-gate-2026-12-04.md", "utf8");
const enabled = report.match(/^IMAGE_ENABLED=(true|false)$/m)?.[1] === "true";
const gateHosts = enabled ? JSON.parse(report.match(/^IMAGE_HOSTS=(\[.*\])$/m)?.[1] ?? "[]") : [];
const response = await fetch("https://api.hotlens.ai/v1/snapshot/ent?boards=50");
if (!response.ok) throw new Error(`HTTP ${response.status}`);
const body = await response.json();
const currentHosts = [];
for (const board of body.data.boards) {
  if (board.hashid !== "DpQvNABoNE" && board.hashid !== "74KvxwokxM") continue;
  for (const item of board.items) if (item.thumbnail) currentHosts.push(new URL(item.thumbnail).hostname);
}
const imageHosts = [...new Set([...currentHosts, ...gateHosts])].sort();
const policy = [
  "default-src 'self'", "connect-src 'self' https://api.hotlens.ai",
  `img-src 'self' data: ${imageHosts.join(" ")}`, "style-src 'self'", "script-src 'self'",
  "base-uri 'none'", "object-src 'none'", "form-action 'none'", "frame-ancestors 'none'", "upgrade-insecure-requests",
].join("; ");
console.log(`Content-Security-Policy: ${policy}`);
console.log("Cache-Control: public, max-age=300, must-revalidate");
NODE
```

The image hosts committed to `_headers` must be the intersection of this list and the successful `image/*` GET evidence from Step 2; remove any host that did not pass. Add `https://hotlens.ai/boards` to sitemap with the actual implementation date from `date +%F`. `robots.txt` remains unchanged.

- [ ] **Step 5: Run GREEN, XSS checks, and Brief regression**

```bash
node --import tsx --test test/public-experience.test.mjs test/site-brief.test.mjs test/site-boards.test.mjs test/boards-data.test.mjs
npm run build
git diff --exit-code e17d0e6 -- site/brief.js
```

Expected: all PASS; Brief file has zero diff; malicious title remains text; non-HTTPS item/image URLs never enter DOM; CSP is the minimum measured set and does not relax `/` or `#brief`.

- [ ] **Step 6: Commit the public boundary**

```bash
git add site/index.html site/_headers site/sitemap.xml test/public-experience.test.mjs test/site-brief.test.mjs test/site-boards.test.mjs
git commit -m "feat: expose boards without changing Brief or global CSP"
```

### Task 9: Update Durable Documentation and Run the Complete Non-Visual Regression

**Files:**
- Modify: `docs/07-rebang抓取.md`
- Modify: `docs/09-发布流程与凭证.md`
- Modify: `README.md`
- Modify: `docs/reports/README.md`
- No production code in this task.

**Interfaces:**
- Consumes: Tasks 1–8 actual implementation and gate result.
- Produces: accurate operator/user documentation and a complete pre-deploy evidence bundle.

- [ ] **Step 1: Document actual, not promised, behavior**

In `docs/07-rebang抓取.md`, document same-page RSC extraction, canonical-URL join, optional fields, `extra` compatibility, image gate result, parser runtime copy, dry-run command, and per-field omission. In `docs/09-发布流程与凭证.md`, document that this change needs runtime collector sync and Pages deployment but no Worker or npm deployment; include the previous-site archive rollback from Task 11. In `README.md`, add the public `https://hotlens.ai/boards` link without promising English translations, universal thumbnails, or cross-device favorites. Index the Task 1 gate report in `docs/reports/README.md`.

- [ ] **Step 2: Run every automated gate from a clean generated state**

```bash
npm test
npm run build
npm run typecheck:worker
npm run check:registry
node scripts/gen-boards.mjs --check --from-file /tmp/hotlens-categories.json
npm run check:boards
npm run test:e2e
node ops/npm-smoke.mjs 0.10.1
git diff --exit-code e17d0e6 -- site/brief.js
shasum -a 256 "海外用户体验报告-2026-12-03.md"
```

Expected: current source tests/build/typecheck/generation/e2e PASS; published `0.10.1` smoke PASS as a baseline check; protected hash exactly equals the Global Constraints value. Do not add counts from subsets to the full `npm test` count. Do not run or describe `0.10.0` as passing; its historical final smoke failure stays in the final report.

- [ ] **Step 3: Check scope and commit documentation separately**

```bash
git status --short
git diff --check
git diff --name-only e17d0e6
```

Expected: only planned files plus the untouched untracked protected report. If any unrelated file appears, stop and identify its origin rather than staging it. Commit:

```bash
git add README.md docs/07-rebang抓取.md docs/09-发布流程与凭证.md docs/reports/README.md
git commit -m "docs: align board operations with real field and rollout boundaries"
```

### Task 10: Independent Specification and Code Review Before Any Deployment

**Files:**
- Review: `docs/superpowers/specs/2026-12-04-hotlens-independent-boards-design.md`, this plan, and `git diff e17d0e6..HEAD`.
- Modify only review-identified files with targeted regression tests.

**Interfaces:**
- Consumes: all implementation commits and Task 9 command outputs.
- Produces: independent APPROVED or concrete blocking findings; implementer self-report is not approval.

- [ ] **Step 1: Run the two-stage fresh review**

Using the established subagent-driven workflow, give a fresh reviewer the approved spec, plan, commit range, exact test outputs, Task 1 gate report, and protected-file constraint. First check spec coverage and truthful public boundaries; then check implementation correctness, races, DOM XSS, storage/share failures, and test quality. The reviewer must not read or alter the protected report.

- [ ] **Step 2: Classify and fix blockers with tests**

Any fabricated field, Brief regression, cross-category stale-response race, unsafe URL/innerHTML, missing CSP host restriction, storage exception escape, incorrect 12-item behavior, or aggregator/internal UI exposure is blocking. For each blocker, write a failing targeted test, observe RED, implement the smallest fix, rerun the targeted test and full Task 9 gates, and commit separately:

```bash
git diff --name-only HEAD
git diff --name-only -z HEAD | xargs -0 git add --
git commit -m "fix: preserve the approved board contract under review"
```

Run this only when the printed diff contains the current fix's files and no unrelated modification; otherwise stop and separate the files first. Repeat independent review after fixes. Do not deploy with unresolved Important/Critical findings.

- [ ] **Step 3: Record review evidence**

Record reviewer verdict, findings, fix commits, and rerun counts in the Task 12 final report outline. A clean review does not substitute for browser/device verification and must not mark those items passed.

### Task 11: Stage Runtime Collection, Push `main`, Deploy Pages, and Verify Non-Visually

**Files:**
- Runtime only: `$HOME/.hotlens` copies via `ops/install.sh`
- Create after verification: `docs/reports/HotLens-boards-deployment-2026-12-04.md` initial deployment evidence section

**Interfaces:**
- Consumes: independent APPROVED Task 10 and all green automated gates.
- Produces: real optional public snapshot fields, pushed commits, deployed `/boards`, captured pre-deploy rollback commit, and non-visual online evidence.

- [ ] **Step 1: Capture rollback state and verify the protected file**

```bash
PRE_BOARDS_COMMIT="$(git rev-parse e17d0e6)"
RELEASE_COMMIT="$(git rev-parse HEAD)"
printf 'pre-boards=%s\nrelease=%s\n' "$PRE_BOARDS_COMMIT" "$RELEASE_COMMIT"
git status --short --branch
shasum -a 256 "海外用户体验报告-2026-12-03.md"
```

Expected: no staged changes, only intended final-report changes if any, protected hash unchanged. Save both `PRE_BOARDS_COMMIT` (the design-only commit before `/boards` implementation) and `RELEASE_COMMIT` (the reviewed deployment commit) in the deployment report before any write/deploy.

- [ ] **Step 2: Sync and dry-run the collector without publishing**

```bash
ops/install.sh --dry
ops/install.sh
CF_TOKEN="${CF_TOKEN:-${CLOUDFLARE_API_TOKEN:-}}" node "$HOME/.hotlens/rebang-fetch.mjs" --dry
```

Inspect `$HOME/.hotlens/rebang/rebang-latest.json`: Xiaohongshu retains rank/title/url/extra; real optional Published/interactions/duration appear where source data exists; non-videos have no duration; if gate failed there is no new Xiaohongshu thumbnail; Douyin/Bilibili are untouched. A failed dry run blocks publication but not truthful reporting; never fill missing fields manually.

- [ ] **Step 3: Publish one validated snapshot and verify the public API**

```bash
set -a
source "$HOME/.hotlens/cf.env"
set +a
export CLOUDFLARE_API_TOKEN="${CLOUDFLARE_API_TOKEN:-${CF_TOKEN:-}}"
node "$HOME/.hotlens/rebang-fetch.mjs"
curl -fsSL "https://api.hotlens.ai/v1/boards/L4MdA5ldxD?t=$(date +%s)" -o /tmp/hotlens-xhs-public.json
node --input-type=module <<'NODE'
import { readFileSync } from "node:fs";
const body = JSON.parse(readFileSync("/tmp/hotlens-xhs-public.json", "utf8"));
const items = body.data.items;
if (!items.length) throw new Error("No public Xiaohongshu items");
for (const item of items) {
  if (item.published_at && !Number.isFinite(Date.parse(item.published_at))) throw new Error("Invalid Published");
  if (item.duration_sec !== undefined && !(item.duration_sec > 0)) throw new Error("Invalid duration");
}
console.log(JSON.stringify({ count: items.length, published: items.filter((x) => x.published_at).length, duration: items.filter((x) => x.duration_sec).length, interactions: items.filter((x) => x.interactions).length, thumbnails: items.filter((x) => x.thumbnail).length }));
NODE
```

If `IMAGE_ENABLED=false`, require `thumbnails: 0` for Xiaohongshu while other counts remain source-dependent. If the publish gate rejects the shard, preserve last-good, record the failure, and do not deploy a UI claiming the new fields are live.

- [ ] **Step 4: Push exactly the reviewed main history and deploy Pages**

```bash
git push origin main
git rev-parse HEAD
git rev-parse origin/main
set -a
source "$HOME/.hotlens/cf.env"
set +a
export CLOUDFLARE_API_TOKEN="${CLOUDFLARE_API_TOKEN:-${CF_TOKEN:-}}"
npx wrangler pages deploy site --project-name=hotlens --branch=main --commit-dirty=true
```

Expected: local and origin hashes match; Wrangler `4.170.0` returns a Pages deployment URL. Record that URL and deployment identifier. Do not run `wrangler deploy`, npm publish, tag creation, or MCP Registry publication.

- [ ] **Step 5: Verify routes, headers, Brief, manifest, and assets without screenshots**

```bash
curl -fsSIL "https://hotlens.ai/boards.html?t=$(date +%s)"
curl -fsSL -D /tmp/boards-headers.txt "https://hotlens.ai/boards?t=$(date +%s)" -o /tmp/boards-online.html
curl -fsSL "https://hotlens.ai/boards-manifest.json?t=$(date +%s)" -o /tmp/boards-manifest-online.json
curl -fsSL "https://hotlens.ai/?t=$(date +%s)" -o /tmp/hotlens-home-online.html
curl -fsSL "https://api.hotlens.ai/brief?t=$(date +%s)" -o /tmp/brief-online.json
node --input-type=module <<'NODE'
import { readFileSync } from "node:fs";
const boards = readFileSync("/tmp/boards-online.html", "utf8");
const home = readFileSync("/tmp/hotlens-home-online.html", "utf8");
const headers = readFileSync("/tmp/boards-headers.txt", "utf8");
const manifest = readFileSync("/tmp/boards-manifest-online.json", "utf8");
const brief = JSON.parse(readFileSync("/tmp/brief-online.json", "utf8"));
if (!/id="board-list"/.test(boards)) throw new Error("Missing /boards app");
if (!/id="brief-app"/.test(home) || !/href="\/boards"/.test(home)) throw new Error("Homepage Brief/entry regression");
if (/tophub|rebang|delivery_id|ledger/i.test(boards + manifest)) throw new Error("Internal public branding leak");
if (!/script-src 'self'/.test(headers) || /img-src[^;]*https:/.test(headers)) throw new Error("CSP mismatch");
if (!Array.isArray(brief.boards) || !brief.generated_at) throw new Error("Brief response regression");
console.log("non-visual online contract PASS");
NODE
```

Expected: `/boards.html` redirects and final `/boards` is 200; exact CSP/self scripts, manifest, Brief, and homepage entry are present. This is not a visual or real-browser pass.

- [ ] **Step 6: Prepare, but do not execute, the previous-site rollback**

```bash
ROLLBACK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/hotlens-boards-rollback.XXXXXX")"
git archive e17d0e6 site | tar -x -C "$ROLLBACK_DIR"
test ! -f "$ROLLBACK_DIR/site/boards.html"
printf '%s\n' "$ROLLBACK_DIR" | tee /tmp/hotlens-boards-rollback-dir
```

If production validation fails, deploy the archived previous site with the same credentials:

```bash
ROLLBACK_DIR="$(< /tmp/hotlens-boards-rollback-dir)"
npx wrangler pages deploy "$ROLLBACK_DIR/site" --project-name=hotlens --branch=main --commit-dirty=true
```

For collector-field problems, restore the previous runtime `.bak` copies created by `ops/install.sh`, rerun the collector, and preserve R2/KV history. Do not delete snapshots or remote-clear browser localStorage. Record whether rollback was executed or merely prepared.

### Task 12: Real-Browser Evidence, Explicit Unverified Gaps, Final Review, and Report

**Files:**
- Modify: `docs/reports/HotLens-boards-deployment-2026-12-04.md`
- Modify: `docs/reports/README.md`
- Create only if needed by reviewed fixes: exact tested fix files

**Interfaces:**
- Consumes: deployed Tasks 1–11 and rollback evidence.
- Produces: final acceptance report with direct evidence separated from unverified items, final independent review, documentation commit, and pushed main.

- [ ] **Step 1: Exercise the real available browser without visual-only automation**

Use the user's ego-browser path and no screenshots. After reading the applicable browser/computer operating instructions at execution time, open `/boards`, wait for real items, and evaluate DOM/layout facts in the browser:

```js
const result = await page.evaluate(() => ({
  path: location.pathname,
  horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
  cards: document.querySelectorAll(".board-card").length,
  smallTargets: [...document.querySelectorAll("button,a,input")].filter((el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && (rect.width < 44 || rect.height < 44);
  }).length,
  internalText: /tophub|rebang|delivery_id|ledger/i.test(document.body.innerText),
}));
```

Exercise category/platform switch, search, Expand, 12-item Load more, image error fallback, storage-disabled fallback, and clipboard denial through real DOM events where the browser permits. Record actual results and browser identity. If a capability or viewport control is unavailable, record that item **未验证** rather than substituting a DOM fake.

- [ ] **Step 2: Separate desktop, emulated mobile, physical mobile, share, and accessibility evidence**

A 390px browser viewport may verify responsive CSS in that browser only; it is not a physical-device pass. Unless actually performed with evidence, explicitly mark:

```text
物理 iOS 设备：未验证
物理 Android 设备：未验证
iOS/Android 系统分享面板：未验证
真实剪贴板授权提示：未验证
VoiceOver/NVDA/TalkBack 读屏：未验证
真实用户发现率、转化率与留存：未验证
```

Keyboard Tab/Enter/Space and focus visibility are passed only for the real browser actually exercised. Automated contrast calculation is evidence for color pairs, not a complete assistive-technology audit.

- [ ] **Step 3: Run a final independent deployed-artifact review**

Give a fresh reviewer the final commit range, online URLs, CSP headers, gate/deployment report, and unverified list. Check that conclusions match evidence, `0.10.0` remains NOT MET, `0.10.1` is the published npm baseline, no npm/Worker release is claimed, `/brief` is unchanged, rollback is accurately described, and no protected report was touched. Fix any documentation overclaim before completion.

- [ ] **Step 4: Complete the report with evidence and commit only documentation**

The final report must include: actual full-test count, build/typecheck/generation/e2e results, data-gate PASS/FAIL and its consequences, collector dry/publish results, real API field coverage, local/origin commit hashes, Pages deployment URL/ID, online non-visual checks, real-browser results, unverified list, independent review verdicts, historical `0.10.0` failure, `0.10.1` smoke result, and rollback prepared/executed status. Do not claim 100% device/accessibility acceptance when items remain unverified.

```bash
git add docs/reports/HotLens-boards-data-gate-2026-12-04.md docs/reports/HotLens-boards-deployment-2026-12-04.md docs/reports/README.md
git commit -m "docs: record boards deployment evidence and unverified device coverage"
git push origin main
git status --short --branch
shasum -a 256 "海外用户体验报告-2026-12-03.md"
```

Expected: origin/main equals local HEAD after push; only the protected report remains untracked if no other user file exists; its hash remains exactly `76667a28de154742ea24ec2b4b7d9fd54cf5c1ec26af0bbea2baf95ddc6bc629`. If deployment or a verification step failed, the final report and conclusion must say so rather than presenting a partial rollout as complete.
