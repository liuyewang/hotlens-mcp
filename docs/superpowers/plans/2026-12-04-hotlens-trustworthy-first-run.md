# HotLens Trustworthy First-Run Experience Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make HotLens trustworthy from first discovery to first successful MCP call, show real English brief content on the public site, and archive point-in-time project reports without changing the Worker/R2 data plane.

**Architecture:** The MCP catalogue will use only HotLens's curated 34-board API with a versioned disk cache, removing the upstream 3,992-board fallback. The Pages site will remain static HTML/CSS with one dependency-free ES module for the live `/brief`; pure response normalization is tested in Node while DOM/accessibility contracts are checked statically. Existing documentation stays in place except two root reports moved into `docs/reports/`, followed by a separate `0.10.0` release and post-publish smoke.

**Tech Stack:** Node.js >=18, TypeScript, native `node:test` through `tsx`, native ESM, static HTML/CSS/JavaScript, Cloudflare Pages, npm Trusted Publishing, MCP Registry, GitHub Actions.

## Global Constraints

- Keep the public MCP discovery contract at exactly **34 readable boards / 9 verticals**; never substitute the upstream 3,992-board catalogue on failure.
- Use this English positioning verbatim in public metadata: `34 Chinese boards, a free English daily brief, and optional BYOK explanations.`
- The website only reads `GET https://api.hotlens.ai/brief`; no Worker deploy, R2 schema change, model call, new tophub request, analytics, framework, or production dependency.
- Live Brief failures must show an error, retry, and raw API link; never substitute illustrative data for a failed live response.
- Do not modify, move, track, or upload `海外用户体验报告-2026-12-03.md`.
- Do not claim real-browser or physical-device layout verification unless such a browser was actually used; static and DOM checks are different evidence.
- Keep the seven current docs and five archived docs in their existing locations; only move the two named root reports.
- Follow TDD for behavior changes and commit each independently reviewable task with only its intended files.

---

### Task 1: Curated MCP Catalogue and Discovery Contract

**Files:**
- Modify: `src/sources/catalog.ts`
- Modify: `src/tools/listBoards.ts`
- Modify: `src/tools/listHotTopics.ts:71-76`
- Modify: `test/mcp-fallback.test.ts:60-72`
- Create: `test/catalog.test.ts`

**Interfaces:**
- Consumes: `GET https://api.hotlens.ai/v1/catalogue`, returning `{ok:true,data:TopHubBoard[]}`.
- Produces: existing `getBoardCatalogue(options?: {refresh?:boolean}):Promise<CatalogueResult>`, existing `findBoard(boards, query)`, and internal `resetBoardCatalogueForTests():void` for isolated tests.
- Cache schema: `{version:2, source:"hotlens", fetchedAt:number, boards:TopHubBoard[]}`. Legacy files without all three new markers are invalid.
- `list_boards` JSON adds `catalogue_source:"network"|"disk"`, returns `total_boards:34`, and uses only the nine current verticals.

- [ ] **Step 1: Write failing catalogue and discovery tests**

Create `test/catalog.test.ts` with a 34-board synthetic fixture, a mocked `fetch`, isolated cache paths, and tool capture. The core assertions are:

```ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  getBoardCatalogue,
  resetBoardCatalogueForTests,
} from "../src/sources/catalog.js";
import { registerListBoards } from "../src/tools/listBoards.js";

const curated = Array.from({ length: 34 }, (_, index) => ({
  hashid: index === 0 ? "ARe1QZ2e7n" : `board-${index}`,
  name: index === 0 ? "拼多多" : `Board ${index}`,
  display: index === 0 ? "实时热销榜" : `Display ${index}`,
  domain: index === 0 ? "p.pinduoduo.com" : `board-${index}.example`,
  cid: "-1",
  category: index === 0 ? "shopping" : "general",
  groups: [index === 0 ? "shopping" : "general"],
}));

function isolate(t: any) {
  const directory = mkdtempSync(join(tmpdir(), "hotlens-catalogue-"));
  const path = join(directory, "boards.json");
  const originalFetch = globalThis.fetch;
  process.env.HOTLENS_CATALOGUE_PATH = path;
  delete process.env.HOTLENS_TOPHUB_KEY;
  resetBoardCatalogueForTests();
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete process.env.HOTLENS_CATALOGUE_PATH;
    resetBoardCatalogueForTests();
    rmSync(directory, { recursive: true, force: true });
  });
  return path;
}

test("a 34-board HotLens catalogue is authoritative and never falls through upstream", async (t) => {
  isolate(t);
  const urls: string[] = [];
  globalThis.fetch = async (input: any) => {
    urls.push(String(input));
    return new Response(JSON.stringify({ ok: true, data: curated }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const result = await getBoardCatalogue({ refresh: true });
  assert.equal(result.boards.length, 34);
  assert.deepEqual(urls, ["https://api.hotlens.ai/v1/catalogue"]);
});

test("a legacy 3992-board disk cache is not trusted", async (t) => {
  const path = isolate(t);
  writeFileSync(path, JSON.stringify({
    fetchedAt: Date.now(),
    boards: Array.from({ length: 3992 }, (_, i) => ({ ...curated[0], hashid: `old-${i}` })),
  }));
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, data: curated }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  const result = await getBoardCatalogue();
  assert.equal(result.source, "network");
  assert.equal(result.boards.length, 34);
});

test("Pinduoduo discovery returns only the readable curated board", async (t) => {
  isolate(t);
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, data: curated }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  let handler: any;
  const server = { tool(...args: any[]) { handler = args.at(-1); } };
  registerListBoards(server as never);
  const result = await handler({ query: "pinduoduo", limit: 20 });
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.total_boards, 34);
  assert.equal(payload.total_matching, 1);
  assert.equal(payload.boards[0].hashid, "ARe1QZ2e7n");
  assert.equal(payload.catalogue_source, "network");
});
```

Add a fourth test proving a valid version-2 cache works offline and a fifth proving network failure with no valid cache rejects rather than calling `api.tophubdata.com/nodes`. Update the existing cache fixture in `test/mcp-fallback.test.ts` to include `version:2` and `source:"hotlens"`.

- [ ] **Step 2: Run the new tests and prove the old behavior fails**

Run:

```bash
node --import tsx --test test/catalog.test.ts test/mcp-fallback.test.ts
```

Expected before implementation: module/test failure around the missing reset API, or the 34-board test falls into the old upstream path. The valid-cache fixture remains the only intended update to the pre-existing test.

- [ ] **Step 3: Implement the curated source, versioned cache, and narrowed schema**

In `src/sources/catalog.ts`, remove the paid/upstream pagination branch and implement these exact decisions:

```ts
interface CatalogueFile {
  version: 2;
  source: "hotlens";
  fetchedAt: number;
  boards: TopHubBoard[];
}

let memory: CatalogueResult | null = null;

export function resetBoardCatalogueForTests(): void {
  memory = null;
}

function readDisk(): CatalogueResult | null {
  try {
    const file = JSON.parse(readFileSync(cachePath(), "utf8")) as Partial<CatalogueFile>;
    if (file.version !== 2 || file.source !== "hotlens") return null;
    if (!Array.isArray(file.boards) || file.boards.length === 0) return null;
    if (typeof file.fetchedAt !== "number" || Date.now() - file.fetchedAt >= DISK_TTL_MS) return null;
    return { boards: file.boards, fetchedAt: file.fetchedAt, source: "disk" };
  } catch {
    return null;
  }
}

function writeDisk(boards: TopHubBoard[]): void {
  try {
    mkdirSync(dirname(cachePath()), { recursive: true });
    const file: CatalogueFile = {
      version: 2,
      source: "hotlens",
      fetchedAt: Date.now(),
      boards,
    };
    writeFileSync(cachePath(), JSON.stringify(file));
  } catch {
    /* A read-only home directory must not turn a good network answer into an error. */
  }
}

async function fetchCatalogue(): Promise<TopHubBoard[]> {
  const payload = await fetchJson<{ ok: boolean; data: Array<Omit<TopHubBoard, "category">> }>(
    "https://api.hotlens.ai/v1/catalogue",
  );
  const boards = (payload.data ?? []).map((board) => ({
    ...board,
    category: board.groups?.[0] ?? CID[board.cid] ?? "general",
  }));
  if (boards.length === 0) throw new Error("HotLens returned an empty curated catalogue");
  return boards;
}
```

Keep the existing memory/network/disk orchestration, but delete `loadConfig`, `NodesResponse`, `MAX_PAGES`, and all `api.tophubdata.com/nodes` access from this module. `getBoardCatalogue()` must not silently return an empty catalogue after both network and valid cache fail.

In `src/tools/listBoards.ts`, import `FREE_CATEGORIES` from `../sources/freeTier.js`, use it for `z.enum`, remove the upstream CID enum, and change the tool description/note to the 34-board contract. Add `catalogue_source: catalogue.source` to the JSON. In `src/tools/listHotTopics.ts`, replace the Hupu example and “any board in the catalogue” promise with a current curated example such as `ARe1QZ2e7n` and the 34-board scope.

- [ ] **Step 4: Run focused and full regression**

Run:

```bash
node --import tsx --test test/catalog.test.ts test/mcp-fallback.test.ts
npm test
npm run build
```

Expected: all focused tests pass, the full suite remains green, and TypeScript has no unused-import or signature errors.

- [ ] **Step 5: Commit the independently reviewable catalogue fix**

```bash
git add src/sources/catalog.ts src/tools/listBoards.ts src/tools/listHotTopics.ts test/catalog.test.ts test/mcp-fallback.test.ts
git commit -m "fix: keep MCP discovery within readable boards"
```

---

### Task 2: Honest Onboarding and English Coverage Copy

**Files:**
- Modify: `README.md`
- Modify: `src/tools/listHotTopics.ts:45-89`
- Modify: `src/tools/listBoards.ts`
- Modify: `package.json:5`
- Modify: `server.json:5`
- Modify: `site/index.html`
- Create: `test/public-experience.test.mjs`

**Interfaces:**
- Consumes: the curated contract from Task 1 and the approved positioning.
- Produces: public copy and static assertions reused by Tasks 3 and 4.

- [ ] **Step 1: Write failing public-copy assertions**

Create `test/public-experience.test.mjs`:

```js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("public onboarding is complete and does not promise universal English", () => {
  const readme = read("README.md");
  const site = read("site/index.html");
  const pkg = JSON.parse(read("package.json"));
  const registry = JSON.parse(read("server.json"));
  assert.match(readme, /"mcpServers"/);
  assert.match(readme, /Node\.js 18 or newer/);
  assert.match(readme, /Use HotLens to list the top 5 current Weibo topics/);
  assert.match(readme, /34 Chinese boards, a free English daily brief, and optional BYOK explanations/i);
  assert.match(site, /"mcpServers"/);
  assert.doesNotMatch(site, /needs an aggregator key|Five boards, twenty items each|Every headline, in English/i);
  assert.doesNotMatch(site, /34 boards[^<.\n]{0,80}in English|China's hottest boards[^<.\n]{0,80}in English/i);
  assert.doesNotMatch(readme, /34 boards[^<.\n]{0,80}in English/i);
  assert.doesNotMatch(readme, /twice-daily snapshot|twice a day/i);
  assert.equal(pkg.description, "34 Chinese boards, a free English daily brief, and optional BYOK explanations.");
  assert.equal(registry.description, pkg.description);
});
```

- [ ] **Step 2: Run the copy test against the current text**

Run `node --test test/public-experience.test.mjs`.

Expected: FAIL on the missing complete configuration, English positioning, stale aggregator-key text, or freshness wording.

- [ ] **Step 3: Apply the approved onboarding and positioning**

In both README Quick Start and the site Install section, publish this complete configuration and first prompt:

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

```text
Requires Node.js 18 or newer. Restart your MCP client after saving the configuration.
Use HotLens to list the top 5 current Weibo topics. Keep the original Chinese titles and include source links and fetched_at.
```

For client-specific commands, verify the current official documentation or local CLI first. Any client without that evidence retains the generic JSON only. Replace “No quota” with “No account, no API key, no per-user quota”, change snapshot language to the actual daily watchlist plus live webhook behavior, and use the approved English positioning in `package.json` and `server.json`.

On the site, remove the aggregator-key sentence, make the brief description platform-count agnostic, and ensure illustrative `explain_topic` output remains explicitly illustrative rather than representing universal translation.

- [ ] **Step 4: Verify copy, catalogue, and build together**

Run:

```bash
node --test test/public-experience.test.mjs
npm test
npm run build
npm run check:registry
```

Expected: all pass; registry metadata remains valid.

- [ ] **Step 5: Commit the copy and onboarding task**

```bash
git add README.md src/tools/listBoards.ts src/tools/listHotTopics.ts package.json server.json site/index.html test/public-experience.test.mjs
git commit -m "docs: make first-run promises match the service"
```

---

### Task 3: Real Live Brief on the Static Site

**Files:**
- Modify: `site/index.html`
- Create: `site/brief.js`
- Create: `test/site-brief.test.mjs`

**Interfaces:**
- Produces `normalizeBrief(payload:unknown, now?:number):BriefView` where `BriefView` is `{generatedAt:string, stale:boolean, boards:Array<{platform:string,label:string,items:BriefItem[]>}>`.
- Produces `fetchBrief(options?:{fetchImpl?:typeof fetch, timeoutMs?:number, now?:number}):Promise<BriefView>`.
- Produces `initLiveBrief(root:HTMLElement, options?:object):Promise<void>` for the Pages component.
- Each normalized board has at most five renderable items; every item has non-empty `title_en` and `url`.

- [ ] **Step 1: Write failing pure-function and network-state tests**

Create `test/site-brief.test.mjs`:

```js
import assert from "node:assert/strict";
import test from "node:test";
import { fetchBrief, normalizeBrief } from "../site/brief.js";

const generatedAt = "2026-12-03T01:10:30.000Z";
const item = (rank) => ({
  rank,
  title_en: `Story ${rank}`,
  gloss: `Context ${rank}`,
  url: `https://example.com/${rank}`,
});

test("normalization reads actual platforms, limits five items, and drops incomplete rows", () => {
  const view = normalizeBrief({
    ok: true,
    data: {
      generated_at: generatedAt,
      boards: [
        { platform: "weibo", platform_en: "Weibo Hot Search", items: [...Array.from({length:6},(_,i)=>item(i+1)), {gloss:"missing title",url:"https://example.com/x"}] },
        { platform: "zhihu", platform_en: "Zhihu", items: [item(1)] },
        { platform: "empty", platform_en: "Empty", items: [] },
      ],
    },
  }, Date.parse("2026-12-03T02:00:00.000Z"));
  assert.equal(view.boards.length, 2);
  assert.equal(view.boards[0].items.length, 5);
  assert.equal(view.stale, false);
});

test("brief older than 36 hours is visibly stale", () => {
  const payload = { ok:true, data:{generated_at:generatedAt, boards:[{platform:"weibo",platform_en:"Weibo",items:[item(1)]}]} };
  assert.equal(normalizeBrief(payload, Date.parse(generatedAt) + 36 * 60 * 60 * 1000 + 1).stale, true);
});

test("empty brief is an empty state, not fabricated content", () => {
  assert.deepEqual(normalizeBrief({ok:true,data:{generated_at:generatedAt,boards:[]}}).boards, []);
});

test("HTTP and malformed responses reject with useful errors", async () => {
  await assert.rejects(fetchBrief({fetchImpl:async()=>new Response("no",{status:503})}), /503/);
  await assert.rejects(fetchBrief({fetchImpl:async()=>Response.json({ok:true,data:{boards:"wrong"}})}), /generated_at|boards|malformed/i);
});
```

- [ ] **Step 2: Run the tests before the module exists**

Run `node --test test/site-brief.test.mjs`.

Expected: FAIL because `site/brief.js` does not yet provide the interface.

- [ ] **Step 3: Implement pure normalization and bounded fetching**

Create `site/brief.js` with no dependencies:

```js
export const BRIEF_URL = "https://api.hotlens.ai/brief";
export const STALE_AFTER_MS = 36 * 60 * 60 * 1000;

export function normalizeBrief(payload, now = Date.now()) {
  if (!payload?.ok || !Array.isArray(payload?.data?.boards)) {
    throw new Error("Malformed brief: boards is not an array");
  }
  const generatedAt = payload.data.generated_at;
  const timestamp = Date.parse(generatedAt);
  if (!Number.isFinite(timestamp)) throw new Error("Malformed brief: invalid generated_at");
  const boards = payload.data.boards.map((board) => ({
    platform: String(board.platform ?? ""),
    label: String(board.platform_en ?? board.platform ?? "Unknown board"),
    items: (Array.isArray(board.items) ? board.items : [])
      .filter((entry) => typeof entry?.title_en === "string" && entry.title_en.trim() && typeof entry?.url === "string" && entry.url.trim())
      .slice(0, 5)
      .map((entry) => ({
        rank: entry.rank,
        title: entry.title_en.trim(),
        gloss: typeof entry.gloss === "string" ? entry.gloss : "",
        url: entry.url,
      })),
  })).filter((board) => board.platform && board.items.length > 0);
  return { generatedAt, stale: now - timestamp > STALE_AFTER_MS, boards };
}

export async function fetchBrief({fetchImpl = globalThis.fetch, timeoutMs = 8000, now = Date.now()} = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(BRIEF_URL, {
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Brief request failed: HTTP ${response.status}`);
    return normalizeBrief(await response.json(), now);
  } finally {
    clearTimeout(timer);
  }
}
```

- [ ] **Step 4: Implement the accessible DOM renderer and retry**

In the same module, build elements with `document.createElement` and `textContent`, never inject API strings through `innerHTML`. Use this structure for `initLiveBrief`:

```js
export async function initLiveBrief(root, options = {}) {
  const status = document.querySelector("#brief-status");
  let activeBoard = 0;
  const load = async () => {
    status.textContent = "Loading the latest English brief…";
    root.replaceChildren();
    try {
      const view = await fetchBrief(options);
      status.textContent = view.stale ? "This brief may be stale" : "Latest brief loaded";
      root.replaceChildren();
      const meta = document.createElement("p");
      meta.className = "brief-meta";
      meta.textContent = `Generated ${new Date(view.generatedAt).toISOString()} · AI-generated English context; verify the source.`;
      root.append(meta);
      if (view.boards.length === 0) {
        const empty = document.createElement("p");
        empty.textContent = "No English brief items are available in this capture.";
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = "Retry";
        retry.addEventListener("click", load);
        root.append(empty, retry);
        return;
      }
      const tabs = document.createElement("div");
      tabs.className = "brief-platforms";
      const list = document.createElement("ol");
      list.className = "brief-list";
      const renderBoard = () => {
        for (const [index, button] of [...tabs.children].entries()) {
          button.setAttribute("aria-pressed", String(index === activeBoard));
        }
        list.replaceChildren();
        for (const entry of view.boards[activeBoard].items) {
          const row = document.createElement("li");
          const link = document.createElement("a");
          link.href = entry.url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = entry.title;
          const gloss = document.createElement("p");
          gloss.textContent = entry.gloss;
          row.append(link, gloss);
          list.append(row);
        }
      };
      view.boards.forEach((board, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = board.label;
        button.setAttribute("aria-pressed", String(index === activeBoard));
        button.addEventListener("click", () => { activeBoard = index; renderBoard(); });
        tabs.append(button);
      });
      const raw = document.createElement("a");
      raw.href = BRIEF_URL;
      raw.textContent = "Read the complete brief JSON";
      root.append(tabs, list, raw);
      renderBoard();
    } catch (error) {
      status.textContent = `Could not load the live brief: ${error instanceof Error ? error.message : String(error)}`;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "Retry";
      retry.addEventListener("click", load);
      const raw = document.createElement("a");
      raw.href = BRIEF_URL;
      raw.textContent = "Read the raw API instead";
      root.replaceChildren(retry, raw);
    }
  };
  await load();
}

if (typeof document !== "undefined") {
  const root = document.querySelector("#brief-app");
  if (root) initLiveBrief(root);
}
```

In the Brief section, add `#brief-app`, `#brief-status` with `role="status" aria-live="polite"`, a `<noscript>` raw API link, and `<script type="module" src="/brief.js"></script>`. Add CSS for platform buttons, list spacing, meta, error/retry, and mobile wrapping using the existing color variables.

- [ ] **Step 5: Verify pure behavior and static wiring**

Run:

```bash
node --test test/site-brief.test.mjs test/public-experience.test.mjs
node --check site/brief.js
npm run build
```

Expected: all pass. These tests prove normalization and wiring, not physical-browser layout.

- [ ] **Step 6: Commit the live brief**

```bash
git add site/index.html site/brief.js test/site-brief.test.mjs
git commit -m "feat: show the real English brief before install"
```

---

### Task 4: Mobile Navigation, Contrast, Tables, and Copy Feedback

**Files:**
- Modify: `site/index.html`
- Modify: `test/public-experience.test.mjs`

**Interfaces:**
- Consumes: the Live Brief IDs and current static site.
- Produces: `.nav-secondary`, `.table-scroll`, `#copy-status`, and consistent `data-copy` button behavior.

- [ ] **Step 1: Add failing accessibility and responsive-structure checks**

Append tests that parse the static HTML/CSS and calculate WCAG contrast:

```js
test("first-run navigation and table semantics survive narrow screens", () => {
  const site = read("site/index.html");
  assert.match(site, /class="nav-primary" href="#brief"/);
  assert.match(site, /class="nav-primary" href="#install"/);
  assert.match(site, /class="table-scroll" tabindex="0" role="region" aria-label="HotLens boards by category"/);
  assert.match(site, /\.table-scroll\s*\{[^}]*overflow-x:\s*auto/s);
  assert.match(site, /id="copy-status" role="status" aria-live="polite"/);
});

function luminance(hex) {
  const channels = hex.match(/\w\w/g).map((part) => parseInt(part, 16) / 255)
    .map((part) => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

test("meaningful secondary text meets normal-text contrast", () => {
  assert.ok(contrast("#8b9098", "#101214") >= 4.5);
  assert.ok(contrast("#8b9098", "#08090a") >= 4.5);
});
```

- [ ] **Step 2: Prove the current structure fails**

Run `node --test test/public-experience.test.mjs`.

Expected: FAIL because the current page hides all navigation and has no named table region or copy status.

- [ ] **Step 3: Implement the targeted CSS and markup**

Mark `Brief` and `Install` as `.nav-primary`, the other navigation links as `.nav-secondary`, and use:

```css
.example-note, footer { color: #8b9098; font-size: 12px; }
.table-scroll { overflow-x: auto; max-width: 100%; }
.table-scroll:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; }
.table-scroll table { min-width: 720px; }
.button { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 18px; border-radius: 7px; font-weight: 600; }
.button-primary { background: var(--accent); color: #08090a; }
.button-secondary { border: 1px solid var(--line); color: var(--text); }
.copy-status { min-height: 20px; color: #8b9098; font-size: 12px; }

@media (max-width: 640px) {
  .topnav { display: flex; gap: 12px; font-size: 13px; }
  .topnav .nav-secondary { display: none; }
}
```

Wrap the category table in `<div class="table-scroll" tabindex="0" role="region" aria-label="HotLens boards by category">`. Keep the two Hero CTAs as real anchors to `#brief` and `#install`. Add one `#copy-status` live region near the install controls.

- [ ] **Step 4: Implement deterministic copy success/failure behavior**

Replace the current copy handler with a `type="button"` handler that catches clipboard rejection, selects the corresponding text for manual copying, and announces the result:

```js
const copyStatus = document.querySelector("#copy-status");
for (const button of document.querySelectorAll("button[data-copy]")) {
  button.addEventListener("click", async () => {
    const text = button.dataset.copy;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      button.textContent = "Copied";
      copyStatus.textContent = "Copied to clipboard.";
    } catch {
      const code = button.parentElement.querySelector("code");
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = "Select & copy";
      copyStatus.textContent = "Automatic copy failed. The text is selected; press Ctrl+C or Command+C.";
    } finally {
      setTimeout(() => { button.textContent = "Copy"; }, 2000);
    }
  });
}
```

- [ ] **Step 5: Run static and full tests**

Run:

```bash
node --test test/public-experience.test.mjs test/site-brief.test.mjs
npm test
npm run build
```

Expected: all pass. Record real-browser layout as unverified unless an actual browser is available and used separately.

- [ ] **Step 6: Commit the accessibility task**

```bash
git add site/index.html test/public-experience.test.mjs
git commit -m "fix: keep first-run controls usable on narrow screens"
```

---

### Task 5: Archive Point-in-Time Reports Without Losing History

**Files:**
- Modify: `docs/README.md`
- Create: `docs/reports/README.md`
- Move: `HotLens-项目接手评审与技术说明书-2026-12-03.md` → `docs/reports/HotLens-项目接手评审与技术说明书-2026-12-03.md`
- Move: `HotLens-R2迁移验收报告-2026-12-03.md` → `docs/reports/HotLens-R2迁移验收报告-2026-12-03.md`
- Create: `test/docs-layout.test.mjs`

**Interfaces:**
- Produces the stable `docs/reports/` location used by the final acceptance report.
- Leaves `docs/archive/` and the seven current documents unchanged.

- [ ] **Step 1: Write the failing documentation-layout test**

```js
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const path = (relative) => new URL(`../${relative}`, import.meta.url);

test("point-in-time reports have one indexed home", () => {
  for (const name of [
    "HotLens-项目接手评审与技术说明书-2026-12-03.md",
    "HotLens-R2迁移验收报告-2026-12-03.md",
  ]) {
    assert.equal(existsSync(path(`docs/reports/${name}`)), true);
    assert.equal(existsSync(path(name)), false);
  }
  const index = readFileSync(path("docs/README.md"), "utf8");
  assert.match(index, /docs\/reports\/|reports\//);
  assert.match(index, /superpowers\/specs/);
});
```

- [ ] **Step 2: Prove the current layout fails**

Run `node --test test/docs-layout.test.mjs`.

Expected: FAIL because both reports still live at the repository root and `reports/` is absent.

- [ ] **Step 3: Move only the two approved reports and write the index**

Run:

```bash
mkdir -p docs/reports
git mv "HotLens-项目接手评审与技术说明书-2026-12-03.md" "docs/reports/HotLens-项目接手评审与技术说明书-2026-12-03.md"
git mv "HotLens-R2迁移验收报告-2026-12-03.md" "docs/reports/HotLens-R2迁移验收报告-2026-12-03.md"
```

Create `docs/reports/README.md` with this policy:

```markdown
# 时点报告

本目录保存某一日期完成评审、迁移或验收时的证据快照，不承担当前事实入口。

- 当前运行事实以 `docs/README.md` 指向的持续维护文档和最新实测为准。
- 报告中的数量、版本、配置和故障状态只在报告日期有效。
- 新报告文件名使用 `HotLens-<主题>-YYYY-MM-DD.md`，写清直接证据和未验证项。
- 原始报告不删除；需要修正当前口径时更新对应的持续维护文档，并在新报告中记录变化。
```

Update `docs/README.md` to link `reports/` and `superpowers/specs/`, preserving all current/archive links and rules. Use Grep to locate and update any tracked references to the two old root paths; do not edit the content of the moved reports.

- [ ] **Step 4: Verify layout, links, and protected user file**

Run:

```bash
node --test test/docs-layout.test.mjs
git diff --check
git status --short
```

Expected: test passes; only the two reports show renames plus intended index/test changes; `海外用户体验报告-2026-12-03.md` remains untracked at the root.

- [ ] **Step 5: Commit the documentation archive**

```bash
git add docs/README.md docs/reports test/docs-layout.test.mjs
git add -A -- "HotLens-项目接手评审与技术说明书-2026-12-03.md" "HotLens-R2迁移验收报告-2026-12-03.md"
git commit -m "docs: separate dated evidence from current operations"
```

---

### Task 6: Release Smoke, Full Verification, Version, and Publication

**Files:**
- Modify: `package.json`, `package-lock.json`, `server.json`
- Modify: `docs/09-发布流程与凭证.md` only where the current release version is stated
- Create: `ops/npm-smoke.mjs`

**Interfaces:**
- `node ops/npm-smoke.mjs <version>` spawns `npx -y hotlens-mcp@<version>` from the user's home directory and asserts five tools, 34 total boards, one Pinduoduo discovery result, a successful first board read, and an explicit `brief_note` on the English news path.

- [ ] **Step 1: Add a release smoke that fails on npm 0.9.0**

Create `ops/npm-smoke.mjs` using raw newline-delimited MCP JSON-RPC, with a 60-second timeout and guaranteed child cleanup. Its key assertions are:

```js
import assert from "node:assert/strict";
import { spawn } from "node:child_process";

const version = process.argv[2] ?? "latest";
const child = spawn("npx", ["-y", `hotlens-mcp@${version}`], {
  cwd: process.env.HOME,
  stdio: ["pipe", "pipe", "pipe"],
});
const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
let buffer = "";
let discovered;
let finished = false;
const timeout = setTimeout(() => finish(new Error("npm smoke timed out")), 60000);

function finish(error) {
  if (finished) return;
  finished = true;
  clearTimeout(timeout);
  child.kill();
  if (error) { console.error(error); process.exitCode = 1; }
  else console.log(`RELEASE SMOKE PASSED: hotlens-mcp@${version}`);
}

child.on("error", finish);
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  const lines = buffer.split("\n");
  buffer = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    if (message.id === 1) {
      send({jsonrpc:"2.0",method:"notifications/initialized"});
      send({jsonrpc:"2.0",id:2,method:"tools/list"});
    } else if (message.id === 2) {
      assert.deepEqual(message.result.tools.map((tool) => tool.name).sort(), [
        "cross_platform_view", "explain_topic", "get_history", "list_boards", "list_hot_topics",
      ]);
      send({jsonrpc:"2.0",id:3,method:"tools/call",params:{name:"list_boards",arguments:{query:"pinduoduo",limit:20}}});
    } else if (message.id === 3) {
      const payload = JSON.parse(message.result.content[0].text);
      assert.equal(payload.total_boards, 34);
      assert.equal(payload.total_matching, 1);
      discovered = payload.boards[0].hashid;
      send({jsonrpc:"2.0",id:4,method:"tools/call",params:{name:"list_hot_topics",arguments:{board:discovered,limit:3}}});
    } else if (message.id === 4) {
      assert.notEqual(message.result.isError, true);
      const payload = JSON.parse(message.result.content[0].text);
      assert.ok(payload.count > 0);
      send({jsonrpc:"2.0",id:5,method:"tools/call",params:{name:"list_hot_topics",arguments:{category:"news",lang:"en",limit:8}}});
    } else if (message.id === 5) {
      assert.notEqual(message.result.isError, true);
      const payload = JSON.parse(message.result.content[0].text);
      assert.ok(Array.isArray(payload.items));
      assert.match(payload.brief_note ?? "", /brief|untranslated/i);
      finish();
    }
  }
});

send({jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2024-11-05",capabilities:{},clientInfo:{name:"hotlens-release-smoke",version:"1.0"}}});
```

Wrap each message handler in `try/catch(error) { finish(error); }` so an assertion failure exits nonzero instead of timing out.

Run `node ops/npm-smoke.mjs 0.9.0`.

Expected: FAIL at `total_boards === 34` because the published old package still has the 3,992-board behavior. This proves the smoke tests the published artifact rather than local `dist`.

- [ ] **Step 2: Run all pre-release verification**

Run:

```bash
npm test
npm run build
npm run typecheck:worker
npm run check:registry
npm run check:boards
npm run gen:boards -- --check
node --check site/brief.js
node --test test/public-experience.test.mjs test/site-brief.test.mjs test/docs-layout.test.mjs
git diff --check
```

Expected: every command exits 0. Any failure returns to the owning task; do not publish over it.

- [ ] **Step 3: Bump to 0.10.0 without creating a tag**

Run:

```bash
npm version 0.10.0 --no-git-tag-version
```

Update both `server.json` version fields to `0.10.0` and the current-version statement in `docs/09-发布流程与凭证.md`. Run `npm run check:registry` and `npm run selfcheck -- --offline`; both must pass. The offline mode avoids treating the not-yet-published npm version as a failure.

- [ ] **Step 4: Commit and push the release candidate**

```bash
git add package.json package-lock.json server.json docs/09-发布流程与凭证.md ops/npm-smoke.mjs
git commit -m "chore: prepare the curated first-run release"
git push origin main
```

Expected: pushed commits contain no `worker/` changes, no credential files, and no user experience report.

- [ ] **Step 5: Deploy Pages and publish through the existing trusted pipeline**

Use the locked Wrangler and existing token workflow:

```bash
set -a
. "$HOME/.hotlens/cf.env"
set +a
export CLOUDFLARE_API_TOKEN="${CLOUDFLARE_API_TOKEN:-${CF_TOKEN:-}}"
npx wrangler pages deploy site --project-name=hotlens --branch=main --commit-dirty=true
```

After the Pages deployment succeeds:

```bash
git tag -a v0.10.0 -m "HotLens 0.10.0"
git push origin v0.10.0
RUN_ID=$(gh run list --workflow publish.yml --limit 1 --json databaseId --jq '.[0].databaseId')
gh run watch "$RUN_ID" --exit-status
```

Expected: Pages deployment returns success and the publish workflow completes green. Do not deploy the Worker.

---

### Task 7: Post-Publish Acceptance and Final UX Report

**Files:**
- Create: `docs/reports/HotLens-双路径UX优化验收-2026-12-04.md`
- Modify: `docs/reports/README.md`

**Interfaces:**
- Consumes: deployed Pages, npm `0.10.0`, MCP Registry, and the same release smoke that failed on `0.9.0`.
- Produces: dated evidence separating verified results from browser/device items that remain unverified.

- [ ] **Step 1: Verify the exact published artifact**

Run:

```bash
npm view hotlens-mcp@0.10.0 version
node ops/npm-smoke.mjs 0.10.0
```

Expected: npm returns `0.10.0`; the same smoke that failed on `0.9.0` prints `RELEASE SMOKE PASSED: hotlens-mcp@0.10.0`.

Query the MCP Registry and confirm `ai.hotlens/hotlens@0.10.0` is present:

```bash
curl -fsSL "https://registry.modelcontextprotocol.io/v0/servers?search=hotlens&limit=50" | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{const data=JSON.parse(s);const versions=data.servers.map(x=>x.server.version);if(!versions.includes("0.10.0"))process.exit(1);console.log(versions)})'
```

- [ ] **Step 2: Verify deployed static assets and API behavior**

Run:

```bash
curl -fsSL https://hotlens.ai/ -o /tmp/hotlens-index-after-ux.html
curl -fsSL https://hotlens.ai/brief.js -o /tmp/hotlens-brief-after-ux.js
node --check /tmp/hotlens-brief-after-ux.js
node - <<'NODE'
const fs = require('node:fs');
const html = fs.readFileSync('/tmp/hotlens-index-after-ux.html','utf8');
for (const required of ['id="brief-app"','"mcpServers"','href="#install"','/brief.js']) {
  if (!html.includes(required)) throw new Error(`Deployed page missing ${required}`);
}
fetch('https://api.hotlens.ai/brief').then(async response => {
  if (!response.ok || response.headers.get('access-control-allow-origin') !== '*') process.exit(1);
  const body = await response.json();
  if (!body.ok || !Array.isArray(body.data?.boards)) process.exit(1);
  console.log(`Live brief verified: ${body.data.boards.length} boards`);
});
NODE
```

Expected: deployed assets contain the new component, JavaScript syntax is valid, and the real brief remains readable with CORS. This is non-visual deployment evidence, not a claim about device layout.

- [ ] **Step 3: Run the final online self-check and inspect the change set**

Run:

```bash
npm run selfcheck
git diff --check
git status --short
```

Expected: self-check passes with npm latest `0.10.0`; the only non-clean entry is the still-untracked, untouched `海外用户体验报告-2026-12-03.md`, until the final acceptance report itself is written.

- [ ] **Step 4: Write the dated acceptance report from actual outputs**

Create `docs/reports/HotLens-双路径UX优化验收-2026-12-04.md`. Record the exact test counts, deployed npm/Registry versions, Pinduoduo before/after results, Live Brief response platform count, Pages checks, documentation moves, and release commit/tag. Include a dedicated `未验证` section for real-browser/physical-device layout and actual user conversion/retention; do not invent analytics or user feedback. Link the report from `docs/reports/README.md`.

The report must also list these impacts in one sentence each: reduced long-tail catalogue scope, increased `/brief` reads without new tophub charges, permanent source/stale labeling, possible old GitHub deep-link breakage, and the new front-end/docs test maintenance.

- [ ] **Step 5: Commit and push only the final documentation**

```bash
git add docs/reports/README.md docs/reports/HotLens-双路径UX优化验收-2026-12-04.md
git commit -m "docs: record verified first-run outcomes"
git push origin main
git status --short
```

Expected: only the user's original report remains untracked. No product changes follow the release tag except this dated evidence document.
