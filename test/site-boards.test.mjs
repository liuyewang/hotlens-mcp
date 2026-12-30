import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { FakeDocument, makeDocument } from "./helpers/fake-dom.mjs";
import { PAGE_SIZE, SNAPSHOT_BASE, normalizeSnapshot } from "../site/js/boards-api.js";
import { visibleItems, renderBoard, renderStatus } from "../site/js/boards-view.js";
import { createBoardsController } from "../site/js/boards.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const manifest = JSON.parse(read("site/boards-manifest.json"));

const DOUYIN = "DpQvNABoNE"; // ent, video, ranked: true
const WECHAT = "WxPub00001"; // ent, publication, ranked: false

function snapshotEnvelope(boards) {
  return { data: { category: "ent", generated_at: "2026-12-03T02:30:00.000Z", boards } };
}

function richItem(overrides = {}) {
  return {
    title: "<img src=x onerror=alert(1)>",
    url: "https://example.com/video/1",
    description: "Beta note",
    platform: "douyin",
    publishedAt: "2026-12-03T01:00:00.000Z",
    capturedAt: "2026-12-03T02:00:00.000Z",
    durationSec: 60,
    interactions: { views: "1131万", likes: "3.6万" },
    thumbnail: "https://example.com/cover.webp",
    rank: 1,
    ...overrides,
  };
}

function richBoard(overrides = {}) {
  return {
    hashid: DOUYIN,
    label: "Douyin",
    ranked: true,
    displayKind: "video",
    status: "fresh",
    capturedAt: "2026-12-03T02:00:00.000Z",
    categories: ["ent"],
    items: [richItem()],
    ...overrides,
  };
}

test("page shell loads only local CSS/JS and exposes the required controls", () => {
  const html = read("site/boards.html");
  assert.match(html, /<link rel="stylesheet" href="\/base\.css\?v=[a-f0-9]{12}">\s*<link rel="stylesheet" href="\/boards\.css\?v=[\w.-]+">/);
  assert.doesNotMatch(html, /<style\b|\sstyle\s*=|\son\w+\s*=|<link rel="stylesheet" href="https?:/i);
  assert.match(html, /<a [^>]*href="\/boards"[^>]*aria-current="page"/);
  assert.match(html, /<h1[^>]*>Trending boards<\/h1>/);
  assert.match(html, /<h2 id="board-heading">/);
  assert.match(html, /<label[^>]*for="board-search"/);
  assert.match(html, /id="category-chips" role="group" aria-label="Categories"/);
  assert.match(html, /id="platform-chips" role="group" aria-label="Boards"/);
  assert.match(html, /<script type="module" src="\/js\/boards\.js\?v=[\w.-]+"><\/script>/);
  assert.match(html, /id="board-search" type="search"/);
  assert.match(html, /id="board-status" role="status" aria-live="polite"/);
  assert.match(html, /id="load-more"/);
  assert.match(html, /<noscript>[\s\S]*https:\/\/api\.hotlens\.ai\/v1\/snapshot\/ent/);
  assert.match(html, /<link rel="canonical" href="https:\/\/hotlens\.ai\/boards">/);
  assert.match(html, /href="\/#brief"/);
  assert.match(html, /Favorites/);
  assert.match(html, /id="board-retry"/);
  // The module entry is the only script; no remote script source.
  assert.doesNotMatch(html, /<script[^>]*src="https?:/);
});

test("visibleItems windows to the larger of PAGE_SIZE and count, after query filtering", () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ title: `Item ${i}` }));
  assert.equal(visibleItems(items, "", 12).length, 12);
  assert.equal(visibleItems(items, "", 24).length, 24);
  assert.equal(visibleItems(items, "Item 29", 12).length, 1);
  assert.equal(visibleItems(items, "no match", 12).length, 0);
});

test("reader text, capture times and selected categories contrast with their actual surfaces", () => {
  const css = read("site/boards.css");
  const luminance = (hex) => {
    const channels = hex.match(/\w\w/g).map((part) => parseInt(part, 16) / 255)
      .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const contrast = (a, b) => {
    const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (l1 + 0.05) / (l2 + 0.05);
  };
  const palette = new Map([...css.matchAll(/(--[\w-]+)\s*:\s*(#[\da-f]{6})\b/gi)].map(([, name, hex]) => [name, hex]));
  const color = (rule, property) => {
    const value = rule?.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`))?.[1].trim();
    const hex = palette.get(value?.match(/^var\((--[\w-]+)\)$/)?.[1]) ?? value;
    assert.match(hex ?? "", /^#[\da-f]{6}$/i, `expected a color for ${property} in ${rule}`);
    return hex;
  };
  const reader = css.match(/\.board-reader\s*\{([^}]+)\}/)?.[1];
  const meta = css.match(/\.board-meta\s*\{([^}]+)\}/)?.[1];
  const selected = css.match(/#category-chips \.chip\[aria-pressed="true"\]\s*\{([^}]+)\}/)?.[1];
  assert.ok(contrast(color(reader, "color"), color(reader, "background")) >= 4.5);
  assert.ok(contrast(color(meta, "color"), color(reader, "background")) >= 4.5);
  assert.ok(contrast(color(selected, "color"), color(selected, "background")) >= 4.5);
});

test("rich media card renders lazy no-referrer empty-alt image, real rank and 01:00 duration", () => {
  const doc = new FakeDocument();
  const board = richBoard();
  const card = renderBoard(doc, board, richItem(), 0);

  const img = card.querySelector("img");
  assert.ok(img, "image present");
  assert.equal(img.getAttribute("loading"), "lazy");
  assert.equal(img.getAttribute("referrerpolicy"), "no-referrer");
  assert.equal(img.getAttribute("alt"), "");
  assert.equal(img.getAttribute("src"), "https://example.com/cover.webp");

  const rank = card.querySelector(".board-rank");
  assert.ok(rank, "rank present for ranked board");
  assert.equal(rank.textContent, "#1");

  const duration = card.querySelector(".board-duration");
  assert.ok(duration, "duration present");
  assert.equal(duration.textContent, "01:00");

  const link = card.querySelector(".board-title");
  assert.equal(link.getAttribute("href"), "https://example.com/video/1");
  assert.equal(link.getAttribute("target"), "_blank");
  assert.equal(link.getAttribute("rel"), "noopener noreferrer");
  assert.equal(link.textContent, "<img src=x onerror=alert(1)>");

  const expand = card.querySelector(".board-expand");
  assert.ok(expand, "expand button present with description");
  assert.equal(expand.getAttribute("aria-expanded"), "false");
  assert.ok(expand.getAttribute("aria-controls"), "aria-controls set");

  // The malicious title string must never reach an attribute value.
  for (const element of [card, ...card.querySelectorAll("*")]) {
    for (const value of Object.values(element.attributes ?? {})) {
      assert.ok(!value.includes("<img"), "no markup injected into attributes");
    }
  }
});

test("an image card without a duration omits the duration element", () => {
  const doc = new FakeDocument();
  const board = richBoard({ displayKind: "news" });
  const item = richItem({ durationSec: undefined });
  const card = renderBoard(doc, board, item, 0);
  assert.equal(card.querySelector(".board-duration"), null);
  const img = card.querySelector("img");
  assert.ok(img, "image still present");
});

test("a row without description has no Expand button", () => {
  const doc = new FakeDocument();
  const board = richBoard();
  const item = richItem({ description: undefined });
  const card = renderBoard(doc, board, item, 0);
  assert.equal(card.querySelector(".board-expand"), null);
});

test("a non-ranked publication carries no rank number", () => {
  const doc = new FakeDocument();
  const board = richBoard({ hashid: WECHAT, label: "WeChat", ranked: false, displayKind: "publication" });
  const item = richItem({ rank: 7, thumbnail: undefined });
  const card = renderBoard(doc, board, item, 0);
  assert.equal(card.querySelector(".board-rank"), null);
});

test("image error removes only the image and keeps the title link", () => {
  const doc = new FakeDocument();
  const board = richBoard();
  const card = renderBoard(doc, board, richItem(), 0);
  const img = card.querySelector("img");
  const before = card.querySelector(".board-title");
  assert.ok(before);

  img.dispatch("error");

  assert.equal(card.querySelector("img"), null);
  const after = card.querySelector(".board-title");
  assert.ok(after, "title link remains");
  assert.equal(after.getAttribute("href"), "https://example.com/video/1");
});

test("renderStatus maps freshness to the four neutral labels only", () => {
  const doc = new FakeDocument();
  assert.equal(renderStatus(doc, "fresh").textContent, "Fresh capture");
  assert.equal(renderStatus(doc, "stale").textContent, "Stale");
  assert.equal(renderStatus(doc, "degraded").textContent, "Degraded");
  assert.equal(renderStatus(doc, "unknown").textContent, "Freshness unknown");
  assert.equal(renderStatus(doc, "something-else").textContent, "Freshness unknown");
});

function mountedController(fetchImpl, options = {}) {
  const doc = makeDocument();
  const controller = createBoardsController(doc, { manifest, fetchImpl, ...options });
  return { doc, controller };
}

test("category and platform chips are real buttons with aria-pressed", async () => {
  const payload = snapshotEnvelope([
    richBoard(),
    {
      hashid: WECHAT,
      source_fetched_at: "2026-12-03T02:00:00.000Z",
      items: [{ title: "WeChat post", url: "https://example.com/wechat/1" }],
    },
  ]);
  const fetchImpl = async () => ({ ok: true, json: async () => payload });
  const { controller } = mountedController(fetchImpl);
  await controller.loadCategory();

  const categoryRow = controller.elements.categoryRow;
  const categoryButtons = categoryRow.querySelectorAll("button");
  assert.ok(categoryButtons.length >= 5, "category chips rendered");
  for (const button of categoryButtons) {
    assert.equal(button.tagName, "button");
    assert.equal(button.className, "chip");
    assert.ok(button.getAttribute("aria-pressed") !== null);
  }

  const platformRow = controller.elements.platformRow;
  const platformButtons = platformRow.querySelectorAll("button");
  assert.equal(platformButtons.length, 2);
  for (const button of platformButtons) {
    assert.equal(button.tagName, "button");
    assert.equal(button.className, "chip");
    assert.ok(button.getAttribute("aria-pressed") !== null);
  }
});

test("selecting the second same-category chip selects its board, not the first", async () => {
  const payload = snapshotEnvelope([
    richBoard({
      hashid: DOUYIN,
      items: [{ title: "Alpha", url: "https://example.com/a" }],
    }),
    {
      hashid: WECHAT,
      source_fetched_at: "2026-12-03T02:00:00.000Z",
      items: [{ title: "Beta", url: "https://example.com/b" }],
    },
  ]);
  const fetchImpl = async () => ({ ok: true, json: async () => payload });
  const { controller } = mountedController(fetchImpl);
  await controller.loadCategory();

  const buttons = controller.elements.platformRow.querySelectorAll("button");
  assert.equal(buttons.length, 2);
  assert.notEqual(buttons[0].textContent, buttons[1].textContent, "labels differ");
  // No aria-label override: the visible label is the accessible name.
  assert.equal(buttons[0].getAttribute("aria-label"), null);
  assert.equal(buttons[1].getAttribute("aria-label"), null);

  buttons[1].dispatch("click");
  const wechatLabel = manifest.boards.find((board) => board.hashid === WECHAT).label;
  assert.equal(controller.state.boardHash, WECHAT);
  assert.equal(controller.elements.heading.textContent, wechatLabel);
});

test("Expand panels in the same board have unique ids and matching aria-controls", async () => {
  const payload = snapshotEnvelope([
    richBoard({
      items: [
        { title: "One", url: "https://example.com/1", description: "First note" },
        { title: "Two", url: "https://example.com/2", description: "Second note" },
      ],
    }),
  ]);
  const fetchImpl = async () => ({ ok: true, json: async () => payload });
  const { controller } = mountedController(fetchImpl);
  await controller.loadCategory();

  const cards = controller.elements.list.children;
  assert.equal(cards.length, 2);
  const panelIds = [];
  for (const card of cards) {
    const expand = card.querySelector(".board-expand");
    const panel = card.querySelector(".board-desc");
    assert.ok(expand, "expand button present");
    assert.ok(panel, "desc panel present");
    assert.equal(expand.getAttribute("aria-controls"), panel.id);
    panelIds.push(panel.id);
  }
  assert.equal(new Set(panelIds).size, panelIds.length, "panel ids are unique");
});

test("category switch fetches the chosen vertical and resets the selected board", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return { ok: true, json: async () => snapshotEnvelope([richBoard()]) };
  };
  const { controller } = mountedController(fetchImpl, { category: "ent" });
  await controller.loadCategory();

  await controller.setCategory("news");

  assert.equal(controller.state.category, "news");
  assert.equal(controller.state.boardHash, null);
  assert.match(calls.at(-1), /\/snapshot\/news\?boards=50/);
});

test("search and load more reset windows, append 12, and hide at the filtered end", async () => {
  const boards = Array.from({ length: 25 }, (_, i) => ({
    hashid: DOUYIN,
    source_fetched_at: "2026-12-03T02:00:00.000Z",
    items: [{ title: `Item ${i}`, url: `https://example.com/${i}` }],
  }));
  const fetchImpl = async () => ({ ok: true, json: async () => snapshotEnvelope(boards) });
  const { controller } = mountedController(fetchImpl);
  await controller.loadCategory();

  assert.equal(controller.state.visibleCount, PAGE_SIZE);
  controller.loadMore();
  assert.equal(controller.state.visibleCount, PAGE_SIZE * 2);

  controller.setQuery("Item 3");
  assert.equal(controller.state.visibleCount, PAGE_SIZE, "search resets window");

  // No more results after the filtered end: the button hides itself.
  controller.setQuery("");
  while (controller.state.visibleCount < 30) controller.loadMore();
  assert.equal(controller.elements.loadMore.hasAttribute("hidden"), true);
});

test("error state shows concrete message, Retry and raw API without prior rows", async () => {
  const failOnce = async () => { throw new Error("Snapshot request failed: HTTP 503"); };
  const { controller } = mountedController(failOnce);
  await controller.loadCategory();

  assert.equal(controller.state.status, "error");
  const retryArea = controller.elements.retryArea;
  assert.match(retryArea.textContent, /HTTP 503/);
  const retry = retryArea.querySelector("button");
  assert.ok(retry, "Retry button present");
  const raw = retryArea.querySelector("a");
  assert.equal(raw.getAttribute("href"), `${SNAPSHOT_BASE}/ent?boards=50`);

  // The previous (nonexistent) category rows are never substituted in.
  assert.equal(controller.state.boards.length, 0);
});

test("a failed category switch drops the previous category chips, heading and board data", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) {
      return {
        ok: true,
        json: async () => snapshotEnvelope([
          richBoard(),
          {
            hashid: WECHAT,
            source_fetched_at: "2026-12-03T02:00:00.000Z",
            items: [{ title: "WeChat post", url: "https://example.com/wechat/1" }],
          },
        ]),
      };
    }
    throw new Error("Snapshot request failed: HTTP 503");
  };
  const { controller } = mountedController(fetchImpl);
  await controller.loadCategory();

  const platformRow = controller.elements.platformRow;
  assert.equal(platformRow.querySelectorAll("button").length, 2);
  assert.match(controller.elements.heading.textContent, /Douyin/);

  await controller.setCategory("news");

  assert.equal(controller.state.status, "error");
  assert.equal(controller.state.boards.length, 0);
  assert.equal(controller.state.boardHash, null);

  // No previous-category chip, heading label or captured meta survives the
  // failure view; the error must not pass off category A's data as category B.
  assert.equal(platformRow.querySelectorAll("button").length, 0);
  assert.equal(controller.elements.heading.textContent, "Boards");
  assert.equal(controller.elements.meta.textContent, "");
});

test("superseded request aborts are ignored and do not flip to error", async () => {
  let firstFetch = true;
  const fetchImpl = (_url, options) => new Promise((resolve, reject) => {
    if (firstFetch) {
      firstFetch = false;
      options.signal.addEventListener("abort", () => reject(new Error("The operation was aborted")));
    } else {
      resolve({ ok: true, json: async () => snapshotEnvelope([richBoard()]) });
    }
  });
  const { controller } = mountedController(fetchImpl);
  await controller.loadCategory();
  await controller.loadCategory();
  assert.equal(controller.state.status, "ready");
  assert.equal(controller.state.error, null);
});

test("URL state persists only category and board, never the search term", async () => {
  const recorded = [];
  const historyImpl = { replaceState: (_state, _unused, url) => recorded.push(url) };
  const fetchImpl = async () => ({ ok: true, json: async () => snapshotEnvelope([richBoard()]) });
  const { controller } = mountedController(fetchImpl, { history: historyImpl, category: "ent" });
  await controller.loadCategory();

  controller.setQuery("private search term");
  controller.selectBoard(DOUYIN);

  assert.ok(recorded.length > 0);
  const lastUrl = recorded.at(-1);
  assert.match(lastUrl, /category=ent/);
  assert.match(lastUrl, /board=/);
  assert.ok(!lastUrl.includes("private search term"), "query term not persisted");
});

function fakeFavoritesStore(records = []) {
  const map = new Map(records.map((r) => [r.url, r]));
  return {
    persistent: true,
    list: () => [...map.values()],
    has: (url) => map.has(url),
    toggle: (snapshot) => {
      if (map.has(snapshot.url)) {
        map.delete(snapshot.url);
        return "removed";
      }
      map.set(snapshot.url, { ...snapshot, savedAt: "2026-12-03T03:00:00.000Z" });
      return "saved";
    },
    clear: (confirmed) => { if (confirmed === true) map.clear(); },
  };
}

test("favorites view lists saved snapshots with browser-only labels and no live claim", async () => {
  const record = {
    title: "Saved headline",
    url: "https://example.com/saved/1",
    platform: "bilibili",
    snapshot: { description: "A note", capturedAt: "2026-12-03T02:00:00.000Z" },
    capturedAt: "2026-12-03T02:00:00.000Z",
    savedAt: "2026-12-03T03:00:00.000Z",
  };
  const fetchImpl = async () => ({ ok: true, json: async () => snapshotEnvelope([richBoard()]) });
  const { controller } = mountedController(fetchImpl, { favoritesStore: fakeFavoritesStore([record]) });
  await controller.loadCategory();

  controller.toggleFavoritesOnly();

  const cards = controller.elements.list.children;
  assert.equal(cards.length, 1);
  const note = cards[0].querySelector(".board-saved-note");
  assert.ok(note, "saved note present");
  assert.match(note.textContent, /Saved on this browser/);
  assert.match(controller.elements.meta.textContent, /not synced across devices/);
  assert.equal(controller.elements.heading.textContent, "Saved on this browser");
});

test("Save button toggles the favorite and reflects aria-pressed", async () => {
  const store = fakeFavoritesStore();
  const fetchImpl = async () => ({ ok: true, json: async () => snapshotEnvelope([richBoard()]) });
  const { controller } = mountedController(fetchImpl, { favoritesStore: store });
  await controller.loadCategory();

  const card = controller.elements.list.children[0];
  const save = card.querySelector(".board-save");
  assert.ok(save, "save button present");
  assert.equal(save.getAttribute("aria-pressed"), "false");

  save.dispatch("click");
  assert.equal(store.has("https://example.com/video/1"), true);

  controller.renderAll();
  const saved = controller.elements.list.children[0].querySelector(".board-save");
  assert.equal(saved.getAttribute("aria-pressed"), "true");
  assert.equal(saved.textContent, "Saved");
});

test("Share button hands the original item URL to the share chain", async () => {
  const seen = [];
  const navigatorImpl = { share: async (data) => { seen.push(data); } };
  const fetchImpl = async () => ({ ok: true, json: async () => snapshotEnvelope([richBoard()]) });
  const { controller } = mountedController(fetchImpl, {
    favoritesStore: fakeFavoritesStore(),
    navigatorImpl,
  });
  await controller.loadCategory();

  const share = controller.elements.list.children[0].querySelector(".board-share");
  share.dispatch("click");
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://example.com/video/1");
  assert.ok(!seen[0].url.includes("/boards"));
});

test("Clear saved keeps favorites on cancel and removes them on confirmation", async () => {
  const store = fakeFavoritesStore([{ title: "X", url: "https://example.com/saved/1" }]);
  let confirmCalls = 0;
  const confirmImpl = () => { confirmCalls += 1; return confirmCalls === 1 ? false : true; };
  const fetchImpl = async () => ({ ok: true, json: async () => snapshotEnvelope([richBoard()]) });
  const { controller } = mountedController(fetchImpl, { favoritesStore: store, confirmImpl });
  await controller.loadCategory();
  controller.toggleFavoritesOnly();

  let clear = controller.elements.clearSaved;
  assert.ok(clear, "clear saved button present");
  clear.dispatch("click");
  assert.equal(store.list().length, 1, "canceled clear keeps favorites");

  clear = controller.elements.clearSaved;
  clear.dispatch("click");
  assert.equal(store.list().length, 0, "confirmed clear removes favorites");
});

test("degraded local storage does not block loading or browsing items", async () => {
  const throwingStorage = {
    getItem() { throw new Error("denied"); },
    setItem() { throw new Error("denied"); },
  };
  const fetchImpl = async () => ({ ok: true, json: async () => snapshotEnvelope([richBoard()]) });
  const { controller } = mountedController(fetchImpl, { storage: throwingStorage });
  await controller.loadCategory();

  assert.equal(controller.state.status, "ready");
  assert.ok(controller.elements.list.children.length >= 1);
});

test("storage degradation warning stays visible after loadCategory and re-renders", async () => {
  const throwingStorage = {
    getItem() { throw new Error("denied"); },
    setItem() { throw new Error("denied"); },
  };
  const fetchImpl = async () => ({ ok: true, json: async () => snapshotEnvelope([richBoard()]) });
  const { controller } = mountedController(fetchImpl, { storage: throwingStorage });
  await controller.loadCategory();

  assert.match(
    controller.elements.status.textContent,
    /Saved for this session only; browser storage is unavailable\./,
  );

  // Another re-render must not overwrite the persistent degradation warning.
  controller.renderAll();
  assert.match(
    controller.elements.status.textContent,
    /Saved for this session only; browser storage is unavailable\./,
  );
});

test("no dynamic module uses innerHTML", () => {
  const view = read("site/js/boards-view.js");
  const controller = read("site/js/boards.js");
  const share = read("site/js/boards-share.js");
  const storage = read("site/js/boards-storage.js");
  for (const source of [view, controller, share, storage]) {
    assert.doesNotMatch(source, /innerHTML/);
  }
});

test("manifest remains the public 34 boards / 9 categories contract", () => {
  assert.equal(manifest.categories.length, 9);
  assert.equal(manifest.boards.length, 34);
});

test("/boards serves an isolated minimum CSP with no remote image wildcard", () => {
  const headers = read("site/_headers");
  const [before, boardsBlock] = headers.split("/boards\n");
  assert.ok(before !== undefined && boardsBlock, "/boards route block present");
  const cspLine = boardsBlock.split("\n").find((line) => line.includes("Content-Security-Policy"));
  assert.ok(cspLine, "/boards CSP directive present");

  assert.match(cspLine, /default-src 'self'/);
  assert.match(cspLine, /connect-src 'self' https:\/\/api\.hotlens\.ai/);
  assert.match(cspLine, /script-src 'self'; style-src 'self'/);
  assert.match(cspLine, /base-uri 'none'/);
  assert.match(cspLine, /object-src 'none'/);
  assert.match(cspLine, /form-action 'none'/);
  assert.match(cspLine, /frame-ancestors 'none'/);
  assert.match(cspLine, /upgrade-insecure-requests/);

  // Images: no `https:` fallback, no `*`, and no thumbnail CDN host in the
  // global block that applies to `/` and `#brief`.
  const imgSrc = cspLine.match(/img-src ([^;]+)/)[1];
  assert.doesNotMatch(imgSrc, /https:|\*/);
  assert.doesNotMatch(before, /douyinpic|hdslb|xiaohongshu|xhslink|rebang/i);
});

test("/boards image allowlist matches the data-gate decision exactly", () => {
  const report = read("docs/reports/HotLens-boards-data-gate-2026-12-04.md");
  const enabled = report.match(/^IMAGE_ENABLED=(true|false)$/m)?.[1] === "true";
  const gateHosts = enabled
    ? JSON.parse(report.match(/^IMAGE_HOSTS=(\[.*\])$/m)?.[1] ?? "[]")
    : [];

  const headers = read("site/_headers");
  const boardsBlock = headers.split("/boards\n")[1];
  assert.ok(boardsBlock, "/boards route block present");
  const imgSrc = boardsBlock.match(/img-src ([^;]+)/)[1];
  const committed = imgSrc.split(/\s+/).filter((token) => token && token !== "'self'" && token !== "data:");
  assert.deepEqual(committed.sort(), [...gateHosts].sort());
});

test("boards public sources never expose aggregator, account, internal paths or pipeline", () => {
  const sources = [
    read("site/boards.html"),
    read("site/js/boards-api.js"),
    read("site/js/boards-view.js"),
    read("site/js/boards.js"),
    read("site/js/boards-share.js"),
    read("site/js/boards-storage.js"),
  ];
  for (const source of sources) {
    assert.doesNotMatch(source, /tophub|rebang|delivery_id|ledger|snapshot:rebang|ops\/ego/i);
  }
});

test("a capture time has a human-readable date and explicit time zone", () => {
  const card = renderBoard(new FakeDocument(), richBoard(), richItem(), 0);
  assert.match(card.querySelector(".board-meta").textContent, /Dec 3, 2026.*10:00 Beijing time/);
});

test("source values remain visible without a description and retain Chinese units", () => {
  for (const [extra, expected] of [["60万", "Source value 60万 (600,000)"],
    ["790.44万", "Source value 790.44万 (7,904,400)"],
    ["1.2亿", "Source value 1.2亿 (120,000,000)"],
    ["1160 万热度", "Heat 1160 万热度 (11,600,000)"],
    ["第01版 : 要闻", "第01版 : 要闻"], ["<svg onload=x>", "<svg onload=x>"]]) {
    const card = renderBoard(new FakeDocument(), richBoard(), richItem({ extra, description: "" }));
    assert.ok(card.querySelector(".board-meta").textContent.includes(expected));
    assert.equal(card.querySelector("svg"), null);
    assert.equal(card.querySelector(".board-expand"), null);
  }
});

test("expanded notes and real interactions do not repeat source values", () => {
  const draw = extra => renderBoard(new FakeDocument(), richBoard(), richItem({ extra }));
  assert.equal(draw("1131万").textContent.split("1131万").length, 2);
  assert.equal(draw("1160 万热度").textContent.split("1160 万热度").length, 2);
  assert.ok(draw("1160 万热度").querySelector(".board-meta").textContent.includes("11,600,000"));
  assert.ok(draw("Author").querySelector(".board-desc").textContent.includes("Author"));
});

test("only exact repeats within a board share a card, keeping every original position", () => {
  const row = { title: "A", url: "https://example.com/a", extra: "10", description: "Note",
    interactions: { likes: "2", shares: "1" } };
  const variants = [
    { url: "https://example.com/b" }, { title: "B" }, { extra: "11" },
    { description: "Other" }, { interactions: { likes: "3", shares: "1" } },
    { platform: "Other" }, { published_at: "2026-12-03T01:00:00Z" },
    { thumbnail: "https://example.com/img" }, { duration_sec: 5 },
  ];
  const items = [row, ...variants.map(change => ({ ...row, ...change })),
    { ...row, rank: 11, interactions: { shares: "1", likes: "2" } },
    { ...row, title: "C" }, { ...row, rank: 13 }, { ...row, title: "D" }];
  const { boards: [first, second] } = normalizeSnapshot(snapshotEnvelope([
    { hashid: DOUYIN, items }, { hashid: WECHAT, items: [row, row] },
  ]), manifest, "ent");
  assert.deepEqual(first.items.map(item => item.rank), [1,2,3,4,5,6,7,8,9,10,12,14]);
  const doc = new FakeDocument();
  const card = renderBoard(doc, first, visibleItems(first.items, "Note", PAGE_SIZE)[0]);
  assert.equal(card.querySelector(".board-rank").textContent, "#1");
  assert.match(card.querySelector(".board-meta").textContent, /Also ranked #11, #13/);
  assert.equal(second.items.length, 1);
  assert.doesNotMatch(renderBoard(doc, second, second.items[0]).textContent, /Also ranked|#1/);
  assert.equal(row.alsoRanked, undefined);
});

test("the page distinguishes snapshot freshness from publication time", () => {
  assert.match(read("site/boards.html"), /Freshness reflects capture time only\. Headlines may be older\./);
});
