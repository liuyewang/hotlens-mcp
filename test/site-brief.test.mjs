import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fetchBrief, normalizeBrief, BRIEF_URL } from "../site/brief.js";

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

// --- Additional contract evidence beyond the brief fixtures -------------

test("normalizes the live flat response shape (no data envelope)", () => {
  // The real GET https://api.hotlens.ai/brief returns a flat object:
  // { date, generated_at, model, note, boards: [...] }. The parser must accept
  // this shape as well as the wrapped { ok, data } envelope used in fixtures.
  const view = normalizeBrief({
    date: "2026-12-04",
    generated_at: generatedAt,
    model: "deepseek-chat",
    boards: [{ platform: "weibo", platform_en: "Weibo Hot Search", items: [item(1), item(2)] }],
  }, Date.parse(generatedAt) + 1000);
  assert.equal(view.generatedAt, generatedAt);
  assert.equal(view.boards.length, 1);
  assert.equal(view.boards[0].platform, "weibo");
  assert.equal(view.boards[0].label, "Weibo Hot Search");
  assert.deepEqual(view.boards[0].items, [
    { rank: 1, title: "Story 1", gloss: "Context 1", url: "https://example.com/1" },
    { rank: 2, title: "Story 2", gloss: "Context 2", url: "https://example.com/2" },
  ]);
});

test("drops rows whose title_en or url is blank after trimming", () => {
  const view = normalizeBrief({
    ok: true,
    data: {
      generated_at: generatedAt,
      boards: [{
        platform: "weibo",
        platform_en: "Weibo",
        items: [
          item(1),
          { rank: 2, title_en: "   ", url: "https://example.com/2" },
          { rank: 3, title_en: "No link", url: "  " },
          { rank: 4, url: "https://example.com/4" },
        ],
      }],
    },
  });
  assert.equal(view.boards[0].items.length, 1);
  assert.equal(view.boards[0].items[0].title, "Story 1");
});

test("keeps only http/https source links and trims the output URL", () => {
  const view = normalizeBrief({
    ok: true,
    data: {
      generated_at: generatedAt,
      boards: [{
        platform: "weibo",
        platform_en: "Weibo",
        items: [
          { rank: 1, title_en: "Safe https", url: "  https://example.com/trim-me  " },
          { rank: 2, title_en: "JavaScript scheme", url: "javascript:alert(1)" },
          { rank: 3, title_en: "Data scheme", url: "data:text/html,<h1>x</h1>" },
          { rank: 4, title_en: "Mailto scheme", url: "mailto:a@b.example" },
          { rank: 5, title_en: "Relative path", url: "/local/path" },
          { rank: 6, title_en: "Safe http", url: "http://example.com/plain" },
        ],
      }],
    },
  });
  assert.equal(view.boards[0].items.length, 2);
  assert.deepEqual(view.boards[0].items.map((entry) => entry.url), [
    "https://example.com/trim-me",
    "http://example.com/plain",
  ]);
});

test("deployment CSP allows the brief API origin for browser fetches", () => {
  const headers = readFileSync(new URL("../site/_headers", import.meta.url), "utf8");
  const csp = headers.split("\n").find((line) => line.includes("Content-Security-Policy"));
  assert.ok(csp, "CSP directive present in _headers");
  assert.match(csp, /connect-src 'self' https:\/\/api\.hotlens\.ai/);
});

test("the brief opens on the reading experience and keeps the board and API paths", () => {
  const site = readFileSync(new URL("../site/index.html", import.meta.url), "utf8");
  const section = site.match(/<section id="brief">([\s\S]*?)<\/section>/)[1];
  const app = section.indexOf('id="brief-app"');
  assert.ok(app > 0 && app < section.indexOf("curl https://api.hotlens.ai/brief"));
  assert.match(section, /href="\/boards"[^>]*>Browse all boards<\/a>/);
  assert.match(section, /<noscript>[\s\S]*href="https:\/\/api\.hotlens\.ai\/brief"/);
});

test("rejects explicit ok:false and an unparseable generated_at", () => {
  assert.throws(
    () => normalizeBrief({ ok: false, data: { generated_at: generatedAt, boards: [] } }),
    /malformed/i,
  );
  assert.throws(
    () => normalizeBrief({ boards: [] }),
    /generated_at|malformed/i,
  );
});

test("a transport failure rejects with the underlying error message", async () => {
  const fetchImpl = async () => { throw new Error("network down: ENOTFOUND"); };
  await assert.rejects(fetchBrief({ fetchImpl }), /network down: ENOTFOUND/);
});

test("fetchBrief aborts once the timeoutMs budget is exceeded", async () => {
  const fetchImpl = (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => {
      reject(new Error("AbortError: The operation was aborted."));
    });
  });
  await assert.rejects(fetchBrief({ fetchImpl, timeoutMs: 20 }), /abort|timeout/i);
});

test("fetchBrief requests the fixed brief URL with a JSON accept header", async () => {
  let seen;
  const fetchImpl = async (url, options) => {
    seen = { url, accept: options.headers.accept };
    return Response.json({ ok: true, data: { generated_at: generatedAt, boards: [] } });
  };
  await fetchBrief({ fetchImpl });
  assert.equal(seen.url, BRIEF_URL);
  assert.match(seen.accept, /application\/json/);
});

// --- Lightweight DOM fakes for the initLiveBrief retry/empty-state paths --

class FakeElement {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.href = "";
    this.target = "";
    this.rel = "";
    this.className = "";
    this.textContent = "";
  }
  select() { this.selected = true; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  addEventListener(type, handler) {
    (this.listeners[type] ??= []).push(handler);
  }
  fire(type) {
    for (const handler of this.listeners[type] ?? []) handler();
  }
  find(predicate) {
    for (const child of this.children) {
      if (predicate(child)) return child;
      const nested = child.find?.(predicate);
      if (nested) return nested;
    }
    return null;
  }
}

function installFakeDocument(statusEl) {
  const fakeDocument = {
    querySelector: (selector) => (selector === "#brief-status" ? statusEl : null),
    createElement: (tag) => new FakeElement(tag),
  };
  globalThis.document = fakeDocument;
  return fakeDocument;
}

const flatBrief = {
  generated_at: generatedAt,
  boards: [{ platform: "weibo", platform_en: "Weibo Hot Search", items: [item(1)] }],
};

test("initLiveBrief renders the real brief: tabs, list, source link, AI caveat", async () => {
  const { initLiveBrief } = await import("../site/brief.js");
  const status = new FakeElement("p");
  installFakeDocument(status);
  const root = new FakeElement("div");

  const fetchImpl = async () => Response.json(flatBrief);
  await initLiveBrief(root, { fetchImpl, now: Date.parse(generatedAt) + 1000 });

  assert.match(status.textContent, /Latest brief · Dec 3, 2026.*09:10 Beijing time/);
  const meta = root.find((el) => el.className === "brief-meta");
  assert.ok(meta, "meta paragraph with generated time and AI caveat");
  assert.match(meta.title, new RegExp(generatedAt.replace(/[.:]/g, "\\$&")));
  assert.match(meta.textContent, /AI-generated|verify the source/i);

  const tabs = root.find((el) => el.className === "brief-platforms");
  assert.ok(tabs);
  assert.equal(tabs.children.length, 1);
  assert.equal(tabs.children[0].textContent, "Weibo Hot Search");

  const list = root.find((el) => el.className === "brief-list");
  assert.ok(list);
  assert.equal(list.children.length, 1);
  const link = list.children[0].children[0];
  assert.equal(link.tag, "a");
  assert.equal(link.href, "https://example.com/1");
  assert.equal(link.rel, "noopener noreferrer");
  assert.equal(link.textContent, "Story 1");

  const raw = root.find((el) => el.tag === "a" && el.href === BRIEF_URL);
  assert.ok(raw, "raw API link present");
  delete globalThis.document;
});

test("initLiveBrief shows an error, Retry, and raw link; Retry reloads successfully", async () => {
  const { initLiveBrief } = await import("../site/brief.js");
  const status = new FakeElement("p");
  installFakeDocument(status);
  const root = new FakeElement("div");

  let attempts = 0;
  let resolveSecond;
  const secondCall = new Promise((resolve) => { resolveSecond = resolve; });
  const fetchImpl = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("503 boom");
    await secondCall;
    return Response.json(flatBrief);
  };

  await initLiveBrief(root, { fetchImpl, now: Date.parse(generatedAt) + 1000 });

  assert.equal(attempts, 1);
  assert.match(status.textContent, /Could not load the live brief:.*503 boom/);
  const retry = root.find((el) => el.tag === "button" && el.textContent === "Retry");
  assert.ok(retry, "Retry button rendered after failure");
  const raw = root.find((el) => el.tag === "a" && el.href === BRIEF_URL);
  assert.ok(raw, "raw API link rendered after failure");

  retry.fire("click");
  resolveSecond();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(attempts, 2, "Retry re-issued the brief request");
  const list = root.find((el) => el.className === "brief-list");
  assert.ok(list, "brief list renders after successful retry");
  delete globalThis.document;
});

test("initLiveBrief renders an empty state with Retry, never fabricated rows", async () => {
  const { initLiveBrief } = await import("../site/brief.js");
  const status = new FakeElement("p");
  installFakeDocument(status);
  const root = new FakeElement("div");

  const fetchImpl = async () => Response.json({ generated_at: generatedAt, boards: [] });
  await initLiveBrief(root, { fetchImpl, now: Date.parse(generatedAt) + 1000 });

  const empty = root.find((el) => el.tag === "p" && /No English brief items/i.test(el.textContent));
  assert.ok(empty, "empty-state paragraph rendered");
  const retry = root.find((el) => el.tag === "button" && el.textContent === "Retry");
  assert.ok(retry, "Retry rendered from the empty state");
  assert.equal(root.find((el) => el.className === "brief-list"), null);
  delete globalThis.document;
});

const mixedBrief = {
  generated_at: generatedAt,
  boards: [
    { platform: "weibo", platform_en: "Weibo", items: [item(1), item(2), item(3)] },
    { platform: "douyin", platform_en: "Douyin", items: [item(1), item(4)] },
    { platform: "zhihu", platform_en: "Zhihu", items: [
      { ...item(5), gloss: " " }, { ...item(6), title_en: "Story 1" }, item(7),
    ] },
  ],
};

async function mountBrief(t, options = {}) {
  const { initLiveBrief } = await import("../site/brief.js");
  const status = new FakeElement("p");
  installFakeDocument(status);
  t.after(() => { delete globalThis.document; });
  const root = new FakeElement("div");
  await initLiveBrief(root, { fetchImpl: async () => Response.json(mixedBrief), now: Date.parse(generatedAt) + 1, ...options });
  return { root, status };
}

test("a quick read takes one sourced story per board, with real ranks and board views", async t => {
  let requests = 0;
  const { root, status } = await mountBrief(t, {
    fetchImpl: async () => { requests++; return Response.json(mixedBrief); },
    now: Date.parse(generatedAt) + 37 * 60 * 60 * 1000,
  });
  assert.match(status.textContent, /This brief may be stale/);
  assert.match(status.textContent, /Dec 3, 2026/);
  const tabs = root.find(el => el.className === "brief-platforms").children;
  assert.deepEqual(tabs.map(button => button.textContent), ["Quick read", "Weibo", "Douyin", "Zhihu"]);
  const list = root.find(el => el.className === "brief-list");
  const titles = () => list.children.map(row => row.find(el => el.tag === "a").textContent);
  assert.deepEqual(titles(), ["Story 1", "Story 4", "Story 7"]);
  assert.equal(list.children[1].find(el => el.className === "brief-source").textContent, "Douyin · #4 · example.com");
  tabs[3].fire("click");
  assert.deepEqual(titles(), ["Story 5", "Story 1", "Story 7"]);
  assert.equal(tabs[3].attributes["aria-pressed"], "true");
  assert.equal(tabs[0].attributes["aria-pressed"], "false");
  tabs[0].fire("click");
  assert.deepEqual(titles(), ["Story 1", "Story 4", "Story 7"]);
  assert.equal(requests, 1);
});

test("copy includes the displayed headlines, original links, context and actual generation time", async t => {
  const copies = [];
  const { root } = await mountBrief(t, { clipboard: { writeText: async text => copies.push(text) } });
  const copy = root.find(el => el.textContent === "Copy 3 stories with links");
  assert.ok(copy);
  copy.fire("click");
  await new Promise(resolve => setImmediate(resolve));
  assert.match(copies[0], /HotLens.*2026-12-03T01:10:30.000Z/);
  assert.match(copies[0], /AI-generated/);
  assert.match(copies[0], /Story 4\nContext 4\nDouyin · #4 · example.com\nhttps:\/\/example.com\/4/);
  assert.doesNotMatch(copies[0], /Story 2/);
  assert.ok(root.find(el => el.attributes?.role === "status" && /Copied/.test(el.textContent)));
  root.find(el => el.textContent === "Weibo").fire("click");
  copy.fire("click");
  assert.match(copies[1], /Story 2/);
  assert.doesNotMatch(copies[1], /Douyin/);
});

test("denied clipboard access offers a selectable text copy, cleared on board change", async t => {
  const { root } = await mountBrief(t, {
    clipboard: { writeText: async () => { throw new Error("denied"); } },
    now: Date.parse(generatedAt) + 48 * 60 * 60 * 1000,
  });
  const copy = root.find(el => el.textContent === "Copy 3 stories with links");
  assert.ok(copy);
  copy.fire("click");
  await new Promise(resolve => setImmediate(resolve));
  const manual = root.find(el => el.tag === "textarea");
  assert.equal(manual.hidden, false);
  assert.equal(manual.readOnly, true);
  assert.equal(manual.selected, true);
  assert.match(manual.value, /This brief may be stale/);
  assert.match(manual.value, /https:\/\/example.com\/7/);
  root.find(el => el.textContent === "Weibo").fire("click");
  assert.equal(manual.hidden, true);
});
