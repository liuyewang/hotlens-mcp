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

test("normalization retains complete boards for expansion and drops incomplete rows", () => {
  const view = normalizeBrief({
    ok: true,
    data: {
      date: "2026-12-03",
      generated_at: generatedAt,
      boards: [
        { platform: "weibo", platform_en: "Weibo Hot Search", items: [...Array.from({length:6},(_,i)=>item(i+1)), {gloss:"missing title",url:"https://example.com/x"}] },
        { platform: "zhihu", platform_en: "Zhihu", items: [item(1)] },
        { platform: "empty", platform_en: "Empty", items: [] },
      ],
    },
  }, Date.parse("2026-12-03T02:00:00.000Z"));
  assert.equal(view.boards.length, 2);
  assert.equal(view.boards[0].items.length, 6);
  assert.equal(view.stale, false);
});

test("brief older than 36 hours is visibly stale", () => {
  const payload = { ok:true, data:{date:"2026-12-03",generated_at:generatedAt, boards:[{platform:"weibo",platform_en:"Weibo",items:[item(1)]}]} };
  assert.equal(normalizeBrief(payload, Date.parse(generatedAt) + 36 * 60 * 60 * 1000 + 1).stale, true);
});

test("empty brief is an empty state, not fabricated content", () => {
  assert.deepEqual(normalizeBrief({ok:true,data:{date:"2026-12-03",generated_at:generatedAt,boards:[]}}).boards, []);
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
      date: "2026-12-03",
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
      date: "2026-12-03",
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
  assert.match(section, /<noscript>[\s\S]*without JavaScript/);
  assert.match(section.split("<noscript>")[0], /id="brief-app"[\s\S]*href="https:\/\/api\.hotlens\.ai\/brief"/);
});

test("rejects explicit ok:false and an unparseable generated_at", () => {
  assert.throws(
    () => normalizeBrief({ ok: false, data: { date: "2026-12-03", generated_at: generatedAt, boards: [] } }),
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
    seen = { url, accept: options.headers.accept, cache: options.cache };
    return Response.json({ ok: true, data: { date: "2026-12-03", generated_at: generatedAt, boards: [] } });
  };
  await fetchBrief({ fetchImpl });
  assert.equal(seen.url, BRIEF_URL);
  assert.equal(seen.cache, "no-cache");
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
  focus(options) { this.focused = options; }
  scrollIntoView(options) { this.scrolled = options; }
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
  date: "2026-12-03",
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

  assert.match(status.textContent, /Latest brief · Generated Dec 3, 2026.*09:10 Beijing time/);
  const meta = root.find((el) => el.className === "brief-meta");
  assert.ok(meta, "meta paragraph with generated time and AI caveat");
  assert.match(meta.title, new RegExp(generatedAt.replace(/[.:]/g, "\\$&")));
  assert.match(meta.textContent, /AI-generated|verify the source/i);

  const tabs = root.find((el) => el.className === "brief-platforms");
  assert.ok(tabs);
  assert.equal(tabs.children.length, 1);
  assert.equal(tabs.children[0].textContent, "Weibo");
  assert.equal(tabs.children[0].attributes["aria-label"], "Weibo Hot Search");

  const list = root.find((el) => el.className === "brief-list");
  assert.ok(list);
  assert.equal(list.children.length, 1);
  const link = list.children[0].children[0];
  assert.equal(link.tag, "a");
  assert.equal(link.href, "https://example.com/1");
  assert.equal(link.rel, "noopener noreferrer");
  assert.equal(link.textContent, "Story 1");

  const raw = root.find((el) => el.tag === "a" && el.href === "https://api.hotlens.ai/brief/2026-12-03");
  assert.ok(raw, "dated API link present");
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

  const fetchImpl = async () => Response.json({ date: "2026-12-03", generated_at: generatedAt, boards: [] });
  await initLiveBrief(root, { fetchImpl, now: Date.parse(generatedAt) + 1000 });

  const empty = root.find((el) => el.tag === "p" && /No English brief items/i.test(el.textContent));
  assert.ok(empty, "empty-state paragraph rendered");
  const retry = root.find((el) => el.tag === "button" && el.textContent === "Retry");
  assert.ok(retry, "Retry rendered from the empty state");
  assert.equal(root.find((el) => el.className === "brief-list"), null);
  delete globalThis.document;
});

const mixedBrief = {
  date: "2026-12-03",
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
  assert.equal(list.children[1].find(el => el.className === "brief-source").textContent, "Douyin · #4 · example.com · Capture time unknown");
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
  assert.ok(copies[0].includes("https://hotlens.ai/?brief=2026-12-03#brief"));
  assert.ok(copies[0].includes("https://api.hotlens.ai/brief/2026-12-03"));
  assert.ok(root.find(el => el.href === "https://hotlens.ai/?brief=2026-12-03#brief"));
  assert.ok(root.find(el => el.href === "https://api.hotlens.ai/brief/2026-12-03"));
  assert.match(copies[0], /AI-generated/);
  assert.match(copies[0], /Story 4\nContext 4\nBoard capture time unknown\nDouyin · #4 · example.com\nhttps:\/\/example.com\/4/);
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
  assert.ok(manual.value.includes("https://hotlens.ai/?brief=2026-12-03#brief"));
  assert.ok(manual.value.includes("https://api.hotlens.ai/brief/2026-12-03"));
  assert.match(manual.value, /https:\/\/example.com\/7/);
  root.find(el => el.textContent === "Weibo").fire("click");
  assert.equal(manual.hidden, true);
});

test("edition links use an explicit calendar date even when generation is delayed", async t => {
  for (const date of [undefined, null, 123, "", "2026-2-03", "2026-02-29", "2026-13-01", "2026-04-31"]) {
    assert.throws(() => normalizeBrief({ ...flatBrief, date }), /invalid date/i);
  }
  const { root } = await mountBrief(t, {
    fetchImpl: async () => Response.json({ ...flatBrief, date: "2026-12-02" }),
  });
  assert.ok(root.find(el => el.href === "https://hotlens.ai/?brief=2026-12-02#brief"));
  assert.ok(root.find(el => el.href === "https://api.hotlens.ai/brief/2026-12-02"));
});

test("opening a dated link fetches that edition and offers a way back to the latest", async t => {
  globalThis.location = new URL("https://hotlens.ai/?brief=2024-02-29#brief");
  t.after(() => { delete globalThis.location; });
  const requests = [];
  const { root, status } = await mountBrief(t, {
    fetchImpl: async url => {
      requests.push(url);
      return Response.json({ ...flatBrief, date: "2024-02-29", generated_at: "2024-03-01T01:00:00Z" });
    },
  });
  assert.deepEqual(requests, ["https://api.hotlens.ai/brief/2024-02-29"]);
  assert.match(status.textContent, /2024-02-29/);
  assert.match(status.textContent, /Generated Mar 1, 2024/);
  assert.doesNotMatch(status.textContent, /latest|stale/i);
  assert.ok(root.find(el => el.href === "https://api.hotlens.ai/brief/2024-02-29"));
  assert.ok(root.find(el => el.href === "/#brief" && el.textContent === "Latest brief"));
});

test("malformed, unavailable or mismatched editions never fall back to the latest brief", async t => {
  t.after(() => { delete globalThis.location; });
  for (const [query, response, expected, requests] of [
    ["?brief=", null, /invalid date/i, []],
    ["?brief=2026-02-29", null, /invalid date/i, []],
    ["?brief=2026-12-03&brief=2026-12-04", null, /invalid date/i, []],
    ["?brief=2026-12-04", new Response("not found", { status: 404 }), /no brief.*2026-12-04/i, [BRIEF_URL + "/2026-12-04"]],
    ["?brief=2026-12-04", Response.json(flatBrief), /date.*match/i, [BRIEF_URL + "/2026-12-04"]],
    ["?brief=2026-12-04", Response.json({ ...flatBrief, date: "2026-12-04", boards: [] }), /no english brief items/i, [BRIEF_URL + "/2026-12-04"]],
  ]) {
    globalThis.location = new URL(query, "https://hotlens.ai/");
    const seen = [];
    const { root, status } = await mountBrief(t, {
      fetchImpl: async url => { seen.push(url); return response; },
    });
    assert.deepEqual(seen, requests);
    assert.ok(expected.test(status.textContent) || root.find(el => expected.test(el.textContent)), status.textContent);
    assert.equal(root.find(el => el.tag === "li" || el.href === BRIEF_URL), null);
    assert.ok(root.find(el => el.href === "/#brief" && el.textContent === "Latest brief"));
  }
});

test("board excerpts expand to the full edition and copy exactly the visible sources, including duplicate ranks", async t => {
  const copies = [];
  const rows = Array.from({ length: 6 }, (_, i) => item(i + 1));
  rows.push({ ...item(7), rank: 4, url: "https://example.org/search?q=rain&order=rank#top" });
  const { root } = await mountBrief(t, {
    fetchImpl: async () => Response.json({
      ...mixedBrief,
      boards: [{ ...mixedBrief.boards[0], items: rows }, ...mixedBrief.boards.slice(1)],
    }),
    clipboard: { writeText: async text => { copies.push(text); } },
  });
  const list = root.find(el => el.tag === "ol");
  const quick = root.find(el => el.textContent === "Quick read");
  const weibo = root.find(el => el.textContent === "Weibo");
  weibo.fire("click");
  assert.equal(list.children.length, 5);
  root.find(el => el.textContent === "Copy 5 stories with links").fire("click");
  assert.doesNotMatch(copies[0], /Story [67]/);
  const more = root.find(el => el.textContent === "Show all 7 stories");
  assert.ok(more && !more.hidden);
  assert.equal(more.attributes["aria-expanded"], "false");
  const original = list.children[1].find(el => el.tag === "details");
  original.open = true;
  more.fire("click");
  assert.equal(more.attributes["aria-expanded"], "true");
  assert.equal(list.children.length, 7);
  assert.deepEqual(list.children[5].scrolled, { block: "start" });
  assert.deepEqual(list.children[5].children[0].focused, { preventScroll: true });
  assert.equal(list.children[1].find(el => el.tag === "details").open, true);
  root.find(el => el.textContent === "Copy 7 stories with links").fire("click");
  assert.ok(copies[1].includes("Story 7\nContext 7\nBoard capture time unknown\nWeibo · #4 · example.org\nhttps://example.org/search?q=rain&order=rank#top"));
  assert.ok(copies[1].includes("Story 4\nContext 4\nBoard capture time unknown\nWeibo · #4 · example.com\nhttps://example.com/4"));
  assert.equal(more.textContent, "Show first 5");
  more.fire("click");
  assert.equal(list.children.length, 5);
  more.fire("click");
  quick.fire("click");
  assert.equal(list.children.length, 3);
  assert.equal(more.hidden, true);
  weibo.fire("click");
  assert.equal(list.children.length, 5);
});

test("a reader can cite one story without copying other headlines", async t => {
  let copied;
  const { root } = await mountBrief(t, { clipboard: { writeText: async text => copied = text } });
  const row = root.find(el => el.className === "brief-list").children[1];
  const cite = row.find(el => el.tag === "button" && el.attributes["aria-label"]?.includes("Story 4"));
  assert.ok(cite);
  cite.fire("click");
  await new Promise(resolve => setImmediate(resolve));
  assert.match(copied, /Story 4\nContext 4\nBoard capture time unknown\nDouyin · #4 · example.com\nhttps:\/\/example.com\/4/);
  assert.ok(copied.includes("https://hotlens.ai/?brief=2026-12-03&board=douyin&story="));
  assert.doesNotMatch(copied, /Story 1|Story 7/);
});

test("Cite keeps the original title and distinguishes board collection from generation", async t => {
  let copied;
  const data = structuredClone(mixedBrief);
  Object.assign(data.boards[0].items[0], { title: "原题", source_fetched_at: "2026-12-03T00:00:02Z",
    correction: { date: "2026-12-16", note: "900 万 means 9 million." } });
  data.boards[1].items[1].source_fetched_at = "invalid";
  const { root } = await mountBrief(t, {
    fetchImpl: async () => Response.json(data),
    clipboard: { writeText: async text => copied = text },
  });
  const rows = root.find(el => el.className === "brief-list").children;
  rows[0].find(el => el.className === "cite-story").fire("click");
  assert.ok(copied.includes("Original: 原题"));
  const notice = "Correction (2026-12-16) · 900 万 means 9 million.";
  assert.equal(rows[0].find(el => el.className === "brief-revision").textContent, notice);
  assert.ok(copied.includes(notice));
  assert.ok(copied.includes("Board captured: 2026-12-03T00:00:02.000Z"));
  assert.ok(copied.includes("Generated " + generatedAt));
  rows[1].find(el => el.className === "cite-story").fire("click");
  assert.doesNotMatch(copied, /Board captured|Original:|Correction/);
  assert.match(copied, /Board capture time unknown/);
  assert.match(rows[0].find(el => el.className === "brief-source").textContent, /Captured Dec 3, 2026, 08:00 Beijing/);
  assert.match(rows[1].find(el => el.className === "brief-source").textContent, /Capture time unknown/);
});

test("correction drafts identify the loaded edition without forwarding visitor query parameters", async t => {
  const { initLiveBrief } = await import("../site/brief.js");
  const link = new FakeElement("a");
  link.href = "https://github.com/liuyewang/hotlens-mcp/issues/new?template=correction.md";
  const status = new FakeElement("p");
  installFakeDocument(status);
  const query = document.querySelector;
  document.querySelector = selector => selector === "#brief-correction" ? link : query(selector);
  const prior = globalThis.location;
  globalThis.location = { search: "?brief=2026-12-03&private=secret" };
  t.after(() => {
    delete globalThis.document;
    if (prior) globalThis.location = prior;
    else delete globalThis.location;
  });
  await initLiveBrief(new FakeElement("div"), { fetchImpl: async () => Response.json(mixedBrief) });
  const result = new URL(link.href);
  assert.equal(result.searchParams.get("template"), "correction.md");
  assert.equal(result.searchParams.get("title"), "[Correction] 2026-12-03 · ");
  assert.deepEqual([...result.searchParams.keys()], ["template", "title"]);
});

test("ambiguous, impossible or post-generation capture times stay unknown", () => {
  for (const stamp of ["2026-12-03", "2026-12-03T00:00:00", "2026-02-30T00:00:00Z", "2026-12-03T02:00:00Z"]) {
    const data = structuredClone(mixedBrief);
    data.boards[0].items[0].source_fetched_at = stamp;
    assert.equal(normalizeBrief(data).boards[0].items[0].captured, undefined, stamp);
  }
});

test("dated headline links select a board and missing boards fall back to the overview", async t => {
  t.after(() => { delete globalThis.location; });
  for (const [key, tab] of [["douyin", "Douyin"], ["unknown", "Quick read"]]) {
    globalThis.location = new URL("https://hotlens.ai/?brief=2026-12-03&board=" + key + "#brief");
    const { root } = await mountBrief(t, { fetchImpl: async () => Response.json(mixedBrief) });
    assert.equal(root.find(el => el.tag === "button" && el.textContent === tab).attributes["aria-pressed"], "true");
  }
});

test("leaving a deep story keeps the address on the visible board after refresh", async t => {
  t.after(() => { delete globalThis.location; delete globalThis.history; });
  const data = structuredClone(mixedBrief);
  data.boards[0].items.push(item(4), item(5), item(6));
  let address;
  const mount = () => mountBrief(t, { fetchImpl: async () => Response.json(data),
    clipboard: { writeText: async text => address = text } });
  const { root } = await mount();
  root.find(el => el.textContent === "Weibo").fire("click");
  root.find(el => el.className === "brief-more").fire("click");
  root.find(el => el.tag === "ol").children[5].find(el => el.className === "story-link").fire("click");
  globalThis.history = { replaceState(_, __, href) { globalThis.location = new URL(href, location); } };
  for (const action of ["collapse", "switch"]) {
    globalThis.location = new URL(address);
    location.searchParams.set("private", "omit");
    const opened = (await mount()).root;
    assert.ok(opened.find(el => el.id === "story"));
    if (action === "collapse") {
      opened.find(el => el.className === "brief-more").fire("click");
      assert.equal(location.search + location.hash, "?brief=2026-12-03&board=weibo#brief");
    }
    opened.find(el => el.textContent === "Douyin").fire("click");
    assert.equal(location.search + location.hash, "?brief=2026-12-03&board=douyin#brief");
    const refreshed = (await mount()).root;
    assert.equal(refreshed.find(el => el.textContent === "Douyin").attributes["aria-pressed"], "true");
    opened.find(el => el.textContent === "Quick read").fire("click");
    assert.equal(location.search + location.hash, "?brief=2026-12-03#brief");
    opened.find(el => el.textContent === "Weibo").fire("click");
    opened.find(el => el.className === "brief-more").fire("click");
    assert.equal(opened.find(el => el.id === "story"), null);
  }
});

test("a citation opens the exact bilingual story beyond the preview even with duplicate ranks", async t => {
  t.after(() => { delete globalThis.location; });
  const data = structuredClone(mixedBrief);
  data.boards[0].items.push(item(4), item(5), { ...item(6), rank: 4, title: "星光大赏阵容" });
  let copied;
  const mount = () => mountBrief(t, { fetchImpl: async () => Response.json(data),
    clipboard: { writeText: async text => copied = text } });
  const { root } = await mount();
  root.find(el => el.textContent === "Weibo").fire("click");
  root.find(el => el.className === "brief-more").fire("click");
  root.find(el => el.tag === "ol").children[5].find(el => el.className === "cite-story").fire("click");
  globalThis.location = new URL(copied.split("\n\n")[1]);
  assert.equal(location.searchParams.get("board"), "weibo");
  assert.equal(copied.split("\n\n")[2], "https://api.hotlens.ai/brief/2026-12-03/weibo/" + location.searchParams.get("story"));
  location.searchParams.set("private", "omit");
  const opened = (await mount()).root;
  const row = opened.find(el => el.attributes["aria-current"] === "true");
  assert.deepEqual(row.scrolled, { block: "start" });
  assert.equal(row.find(el => el.tag === "a").textContent, "Story 6");
  assert.equal(row.find(el => el.className === "brief-original").textContent, "星光大赏阵容");
  const report = row.find(el => el.className === "story-correction");
  assert.equal(report.rel, "noreferrer");
  const draft = new URL(report.href);
  assert.equal(draft.origin + draft.pathname, "https://github.com/liuyewang/hotlens-mcp/issues/new");
  assert.deepEqual([...draft.searchParams], [
    ["template", "correction.md"], ["title", "[Correction] " + copied.split("\n\n")[2]],
  ]);
  const usage = row.find(el => el.className === "story-usage");
  assert.equal(usage.rel, "noreferrer");
  const usageDraft = new URL(usage.href);
  assert.equal(usageDraft.origin + usageDraft.pathname, draft.origin + draft.pathname);
  assert.deepEqual([...usageDraft.searchParams], [
    ["template", "usage.md"], ["title", "[Use case] " + copied.split("\n\n")[2]],
  ]);
  assert.match(row.find(el => el.className === "story-disclosure").textContent, /public.*GitHub/i);
  opened.find(el => el.textContent === "Douyin").fire("click");
  assert.equal(opened.find(el => el.className === "story-correction"), null);
  assert.equal(opened.find(el => el.className === "story-usage"), null);
  data.boards[0].items.pop();
  const changed = (await mount()).root;
  assert.equal(changed.find(el => el.className === "story-correction"), null);
  assert.equal(changed.find(el => el.className === "story-usage"), null);
  assert.equal(changed.find(el => el.attributes["aria-current"] === "true"), null);
  assert.ok(changed.find(el => el.textContent.includes("Story unavailable")));
  assert.equal(changed.find(el => el.className === "cite-story"), null);
  assert.equal(changed.find(el => el.className === "brief-list"), null);
  assert.equal(changed.find(el => el.className === "brief-edition").href, "https://hotlens.ai/?brief=2026-12-03#brief");
});

test("a missing or ambiguous story address never falls through to a different ranking", async t => {
  t.after(() => { delete globalThis.location; });
  const base = "brief=2026-12-03&board=weibo&story=abc";
  for (const query of ["board=weibo&story=abc", "brief=2026-12-03&story=abc",
    base + "&story=def", base + "&board=douyin", base + "&brief=2026-12-04", "brief=2026-12-03&board=weibo&story="]) {
    globalThis.location = new URL("https://hotlens.ai/?" + query + "#story");
    let reads = 0;
    const { root, status } = await mountBrief(t, {fetchImpl: async () => { reads++; return Response.json(mixedBrief); }});
    assert.equal(reads, 0, query);
    assert.match(status.textContent, /incomplete or ambiguous/i);
    assert.equal(root.find(el => el.tag === "ol"), null);
  }
});

test("a seven-day search keeps terms local, preserves repeated rankings and retries only failed reads", async () => {
  const { createSearch } = await import("../site/js/brief-search.js");
  const calls = [];
  const make = date => ({ ...flatBrief, date, boards: [{ ...flatBrief.boards[0],
    items: [{ ...item(1), title: "现在就出发", gloss: "Natural High" }] }] });
  const search = createSearch(normalizeBrief(make("2026-12-16")), date => fetchBrief({date, fetchImpl: async url => {
    calls.push(url);
    if (date.endsWith("15")) return new Response("", {status:404});
    if (date.endsWith("14") && calls.length <= 6) return new Response("", {status:503});
    return Response.json(make(date));
  }}));
  assert.deepEqual(calls, []);
  const first = await search("  NATURAL   high ");
  assert.deepEqual(first.missing, ["2026-12-15"]);
  assert.deepEqual(first.failed, ["2026-12-14"]);
  assert.equal(first.results.length, 5);
  assert.deepEqual(calls, [15,14,13,12,11,10].map(day=>BRIEF_URL+"/2026-12-"+day));
  const retry = await search("现在就出发");
  assert.equal(calls.length,7);
  assert.deepEqual(retry.failed, []);
  assert.equal(retry.results.length,6);
  assert.equal(new Set(retry.results.map(x=>x.href)).size,6);
  assert.match(retry.results[1].href,/brief=2026-12-14&board=weibo&story=[a-z0-9]+#story$/);
  assert.equal((await search("absent")).results.length,0);
  assert.equal(calls.length,7);
});

test("a missing selected edition still allows searching earlier dates without going before launch", async () => {
  const { createSearch } = await import("../site/js/brief-search.js");
  const dates = [];
  const search = createSearch({date: "2026-12-03", missing: true}, async date => {
    dates.push(date);
    return normalizeBrief({ ...flatBrief, date });
  });
  const found = await search("Story 1");
  assert.deepEqual(dates, ["2026-12-02"]);
  assert.equal(found.results[0].date, "2026-12-02");
  assert.deepEqual(found.missing, ["2026-12-03"]);
});

test("archive keywords stay within a story and quoted phrases preserve word order", async () => {
  const { createSearch } = await import("../site/js/brief-search.js");
  const view = normalizeBrief({ ...flatBrief, date: "2026-12-02", boards: [{
    platform: "weibo", items: [
      { ...item(1), title: "充电宝", title_en: "Power banks sell for 400 yuan", gloss: "New standard" },
      { ...item(2), title_en: "Shanghai marathon", gloss: "Running event" }
    ]
  }] });
  const search = createSearch(view, () => assert.fail("no earlier edition"));
  for (const query of ["４００ power banks", "banks 充电宝", '"Power banks"', "“power banks”"]) {
    const { results } = await search(query);
    assert.deepEqual(results.map(r => r.item.rank), [1], query);
    assert.equal(results[0].showGloss, false);
  }
  assert.equal((await search("standard 充电宝")).results[0].showGloss, true);
  for (const query of ['"400 power banks"', "Shanghai power", '"banks sell" Shanghai', '""']) {
    assert.equal((await search(query)).results.length, 0, query);
  }
});

test("archive searches match straight and curly apostrophes in official English titles", async () => {
  const { createSearch } = await import("../site/js/brief-search.js");
  const view = normalizeBrief({ ...flatBrief, date: "2026-12-02", boards: [{
    platform: "weibo", items: [{ ...item(1), title: "云初令", title_en: "Yun Chu Ling",
      gloss: "The drama is called Yunchu's Vengeance." }]
  }] });
  const search = createSearch(view, () => assert.fail("no earlier edition"));
  for (const query of ["Yunchu’s Vengeance", '"Yunchu’s Vengeance"', "Yun Chu Ling", "云初令"]) {
    const { results } = await search(query);
    assert.equal(results.length, 1, query);
    assert.equal(results[0].showGloss, query.includes("Vengeance"));
  }
});

test("searching across editions keeps the correction draft free of dates and search terms", async t => {
  const { mountSearch } = await import("../site/js/brief-search.js");
  const previous = globalThis.document;
  t.after(() => { globalThis.document = previous; });
  const doc = installFakeDocument();
  const elements = {};
  doc.querySelector = selector => elements[selector] ??= new FakeElement(selector);
  const panel = doc.querySelector("#brief-search");
  panel.querySelector = doc.querySelector;
  panel.hidden = true;
  const toggle = doc.querySelector("#search-toggle");
  toggle.focus = doc.querySelector("input").focus = () => {};
  const draft = doc.querySelector("#brief-correction");
  const base = "https://github.com/liuyewang/hotlens-mcp/issues/new?template=correction.md";
  const dated = base + "&title=%5BCorrection%5D+2026-12-03+%C2%B7+";
  draft.href = dated;
  mountSearch({ date: "2026-12-03", boards: [{items: []}] }, async date => ({
    date, boards: [{platform: "weibo", label: "Weibo", items: [
      {title: "Private query", gloss: "", url: "https://example.org/", rank: 1}
    ]}]
  }));
  toggle.onclick();
  elements.input.value = "private query";
  await elements.button.onclick();
  assert.equal(elements.ol.children.length, 1);
  assert.equal(draft.href, base);
  panel.onkeydown({key: "Escape"});
  assert.equal(draft.href, dated);
});

test("search citations keep the board capture distinct from the edition and survive clipboard denial", async t => {
  const { mountSearch } = await import("../site/js/brief-search.js");
  const previous = globalThis.document;
  t.after(() => { globalThis.document = previous; });
  const doc = installFakeDocument();
  const elements = {};
  doc.querySelector = selector => elements[selector] ??= new FakeElement(selector);
  doc.querySelector("#brief-search").querySelector = doc.querySelector;
  const entry = { title: "Concert cancelled", original: "演唱会取消", gloss: "", rank: 6,
    captured: "2026-12-01T14:00:00Z", revision: "Correction (2026-12-03) · Updated title", url: "https://example.com/6" };
  const view = { date: "2026-12-02", boards: [{ platform: "weibo", label: "Weibo Hot Search",
    items: [entry, {...entry, rank: 17, captured: undefined, revision: undefined, url: "https://s.weibo.com/weibo?q=concert"}] }] };
  let text;
  mountSearch(view, null, {format: d => d.toISOString()}, {writeText: async value => { text = value; }});
  elements.input.value = "concert";
  await elements.button.onclick();
  const [first, second] = elements.ol.children;
  await first.find(el => el.tag === "button").onclick();
  assert.ok(text.includes("Weibo Hot Search · #6"));
  assert.ok(text.includes("Captured 2026-12-01T14:00:00.000Z"));
  assert.ok(text.includes("演唱会取消") && text.includes("AI") && text.includes(entry.title));
  const key = new URL(first.children[0].href, "https://hotlens.ai").searchParams.get("story");
  assert.ok(text.includes("Source: " + entry.url));
  assert.ok(text.includes("https://api.hotlens.ai/brief/2026-12-02/weibo/" + key));
  const record = first.find(el => el.className === "story-json");
  assert.equal(record.href, "https://api.hotlens.ai/brief/2026-12-02/weibo/" + key);
  assert.ok(text.includes(entry.revision) && text.endsWith("https://hotlens.ai" + first.children[0].href));
  mountSearch(view, null, null, {writeText: async () => { throw Error("denied"); }});
  await elements.button.onclick();
  const row = elements.ol.children[1];
  await row.find(el => el.tag === "button").onclick();
  const manual = row.find(el => el.tag === "textarea");
  assert.ok(manual.selected && manual.value.includes("Capture time unknown"));
  assert.match(manual.value, /#17 · Search results/);
  assert.ok(manual.value.includes("Source: https://s.weibo.com/weibo?q=concert"));
  assert.ok(manual.value.includes("https://api.hotlens.ai/brief/2026-12-02/weibo/"));
  assert.ok(manual.value.endsWith("https://hotlens.ai" + second.children[0].href));
  assert.doesNotMatch(manual.value, /Correction/);
});

test("uppercase OR searches alternate spellings once per ranking and respects quoted phrases", async () => {
  const { createSearch } = await import("../site/js/brief-search.js");
  const view = normalizeBrief({ ...flatBrief, date: "2026-12-02", boards: [{
    platform: "weibo", items: [
      { ...item(1), title: "云初令", title_en: "Yun Chu Ling", gloss: "Yunchu's Vengeance" },
      { ...item(2), title: "云初令热度", title_en: "Yunchu returns", gloss: "New drama" },
      { ...item(3), title: "其他", title_en: "Tea or coffee", gloss: "Food" }
    ]
  }] });
  const search = createSearch(view, () => assert.fail("no earlier edition"));
  const ranks = async q => (await search(q)).results.map(r => r.item.rank);
  assert.deepEqual(await ranks('"Yun Chu" OR Yunchu drama'), [1, 2]);
  assert.deepEqual(await ranks('云初令 OR "Yun Chu"'), [1, 2]);
  assert.deepEqual(await ranks('"Tea OR coffee"'), [3]);
  assert.deepEqual(await ranks("Yun or coffee"), []);
  assert.deepEqual(await ranks("OR 云初令 OR"), [1, 2]);
  assert.deepEqual(await ranks("OR OR"), []);
  assert.deepEqual((await search("Vengeance OR 云初令")).results.map(r => r.showGloss), [false, false]);
  assert.deepEqual((await search("Vengeance OR drama")).results.map(r => r.showGloss), [true, true]);
});


test("search avoids single-story citations when two entries have the same identity", async () => {
  const { createSearch } = await import("../site/js/brief-search.js");
  const row = { title: "Concert", original: "演唱会", gloss: "", rank: 1, url: "https://example.org" };
  const board = { platform: "weibo", label: "Weibo", items: [row] };
  for (const boards of [[{ ...board, items: [row, { ...row, title: "Other" }] }], [board, board]]) {
    const { results } = await createSearch({ date: "2026-12-02", boards })("concert");
    assert.ok(results.length);
    for (const result of results) {
      assert.equal(result.href, "/?brief=2026-12-02#brief");
      assert.equal(result.json, "https://api.hotlens.ai/brief/2026-12-02");
    }
  }
});

test("Cite falls back to the dated edition when the API cannot distinguish identical items", async t => {
  const data = structuredClone(mixedBrief);
  data.boards[0].items.push({ ...data.boards[0].items[0] });
  let copied;
  const { root } = await mountBrief(t, { fetchImpl: async () => Response.json(data),
    clipboard: { writeText: async text => copied = text } });
  root.find(el => el.textContent === "Weibo").fire("click");
  root.find(el => el.className === "cite-story").fire("click");
  assert.deepEqual(copied.split("\n\n").slice(1, 3), [
    "https://hotlens.ai/?brief=2026-12-03#brief", "https://api.hotlens.ai/brief/2026-12-03",
  ]);
  assert.ok(copied.includes(data.boards[0].items[0].url));
});

test("batch copies link each visible story to the same record as its Cite button", async t => {
  let copied;
  const { root } = await mountBrief(t, { clipboard: { writeText: async text => copied = text } });
  root.find(el => el.className === "brief-copy").fire("click");
  const excerpts = copied.split("\n\n").slice(4);
  assert.equal(excerpts.length, 3);
  const rows = root.find(el => el.className === "brief-list").children;
  for (const [index, row] of [...rows].entries()) {
    row.find(el => el.className === "cite-story").fire("click");
    const link = copied.split("\n\n")[1];
    assert.match(link, /&story=\w+#story$/);
    assert.ok(excerpts[index].endsWith(link));
  }
});

test("batch links skip ambiguous records and a one-row board copies both exact links", async t => {
  const data = structuredClone(mixedBrief);
  data.boards[0].items.push(item(1));
  data.boards[1].items = [item(4)];
  let copied;
  const { root } = await mountBrief(t, {
    fetchImpl: async () => Response.json(data),
    clipboard: { writeText: async text => copied = text },
  });
  const copy = root.find(el => el.className === "brief-copy");
  root.find(el => el.textContent === "Weibo").fire("click");
  copy.fire("click");
  assert.deepEqual(copied.split("\n\n").slice(4).map(part => part.includes("&story=")), [false, true, true, false]);
  root.find(el => el.textContent === "Douyin").fire("click");
  copy.fire("click");
  const single = copied;
  root.find(el => el.className === "cite-story").fire("click");
  assert.equal(single, copied);
  assert.ok(single.includes("/brief/2026-12-03/douyin/"));
});

test("quick read includes the fourth platform and offers an exact link separate from Cite", async t => {
  const data = structuredClone(mixedBrief);
  data.boards[1].platform_en = "Douyin Video Rankings";
  data.boards.push({ platform: "bilibili", platform_en: "Bilibili Ranking", items: [item(8)] });
  let text;
  const { root } = await mountBrief(t, { fetchImpl: async () => Response.json(data),
    clipboard: { writeText: async value => { text = value; } } });
  const rows = root.find(el => el.className === "brief-list").children;
  assert.equal(rows.length, 4);
  assert.deepEqual(root.find(el => el.className === "brief-platforms").children.map(el => el.textContent),
    ["Quick read", "Weibo", "Douyin", "Zhihu", "Bilibili"]);
  const row = rows[3];
  row.find(el => el.className === "story-link").fire("click");
  const link = text;
  assert.match(link, /^https:\/\/hotlens\.ai\/\?brief=2026-12-03&board=bilibili&story=\w+#story$/);
  row.find(el => el.className === "cite-story").fire("click");
  assert.equal(text.split("\n\n")[1], link);
  assert.ok(text.includes("Context 8"));
  const record = row.find(el => el.className === "story-details").find(el => el.className === "story-json");
  assert.equal(record.href, text.split("\n\n")[2]);
  assert.equal(record.type, "application/json");
});

test("duplicate records have no misleading single-story link", async t => {
  const data = structuredClone(flatBrief);
  data.boards[0].items.push(item(1));
  const { root } = await mountBrief(t, { fetchImpl: async () => Response.json(data) });
  assert.equal(root.find(el => el.className === "story-link"), null);
  assert.equal(root.find(el => el.className === "story-json"), null);
  assert.ok(root.find(el => el.className === "cite-story"));
});

test("short English terms and quoted phrases use word boundaries without requiring Chinese spaces", async () => {
  const { createSearch } = await import("../site/js/brief-search.js");
  const view = normalizeBrief({ ...flatBrief, date: "2026-12-02", boards: [{
    platform: "weibo", items: [
      ["零售", "Retail and air travel", "An airline claims a deal."],
      ["国产ＡＩ工具", "New tools", "Software"],
      ["发布", "OpenAI releases a model", "New product"],
      ["片花", "AI-generated trailer", "Video"],
      ["新歌", "A song by Li", "Live show"],
      ["电池", "Power banks", "Devices"],
      ["笔记", "A headline about rain", "AI in China"],
      ["软件", "C++ for beginners", "Code"],
      ["销量", "EV2 sales", "Cars"],
    ].map(([title, title_en, gloss], i) => ({ ...item(i + 1), title, title_en, gloss }))
  }] });
  const search = createSearch(view, () => assert.fail("no earlier edition"));
  const ranks = async query => (await search(query)).results.map(r => r.item.rank);
  for (const q of ["AI", "ai", "“AI”", '"ＡＩ"']) assert.deepEqual(await ranks(q), [2, 4, 7]);
  assert.deepEqual((await search("AI")).results.map(r => r.showGloss), [false, false, true]);
  assert.deepEqual(await ranks("AI OR OpenAI"), [2, 3, 4, 7]);
  assert.deepEqual(await ranks('"国产"'), [2]);
  assert.deepEqual(await ranks("Li"), [5]);
  assert.deepEqual(await ranks("EV"), []);
  assert.deepEqual(await ranks('"power bank"'), []);
  assert.deepEqual(await ranks("power bank"), [6]);
  assert.deepEqual(await ranks('"C++"'), [8]);
  assert.deepEqual(await ranks('"[.*"'), []);
});

test("platform links distinguish searches, questions, topics and videos without guessing redirects", async () => {
  const { platformLinkType } = await import("../site/js/brief-search.js");
  for (const [path, label] of [
    ["s.weibo.com/weibo?q=example", "Search results"],
    ["www.baidu.com/s?wd=example", "Search results"],
    ["www.zhihu.com/question/123", "Question"],
    ["www.zhihu.com/pin/2112570692633993370", "Post"],
    ["www.douyin.com/hot/123", "Topic"],
    ["www.douyin.com/video/123", "Video"],
    ["www.bilibili.com/video/av123/", "Video"],
    ["b23.tv/BV1oa1SzYESK", "Short link"],
    ["www.zhihu.com/question/123/answer/456", ""],
    ["s.weibo.com.example.org/weibo?q=example", ""],
    ["www.douyin.com/video/", ""],
    ["s.weibo.com/weibo", ""],
  ]) assert.equal(platformLinkType("https://" + path), label, path);
});

test("the reader and copied citation identify a changing search page", async t => {
  const data = structuredClone(flatBrief);
  const url = "https://s.weibo.com/weibo?q=example";
  data.boards[0].items[0].url = url;
  let text;
  const { root } = await mountBrief(t, { fetchImpl: async () => Response.json(data),
    clipboard: { writeText: async value => text = value } });
  assert.match(root.find(el => el.className === "brief-source").textContent, /Search results/);
  root.find(el => el.className === "cite-story").fire("click");
  assert.ok(text.includes("Search results"));
  assert.ok(text.includes(url));
});

test("search flags one capture across editions without merging citations or similar rankings", async t => {
  const { mountSearch } = await import("../site/js/brief-search.js");
  const previous = globalThis.document;
  t.after(() => { globalThis.document = previous; });
  const doc = installFakeDocument();
  const elements = {};
  doc.querySelector = id => elements[id] ??= new FakeElement(id);
  doc.querySelector("#brief-search").querySelector = doc.querySelector;
  const item = { rank: 5, original: "同一作品", title: "Trailer", gloss: "",
    url: "https://www.bilibili.com/video/av123/", captured: "2026-12-01T14:00:00Z" };
  const day = (date, changes = {}, platform = "bilibili") => ({ date, boards: [{
    label: platform, platform, items: [{ ...item, ...changes }]
  }] });
  let text;
  const run = async (latest, earlier) => {
    mountSearch(latest, async () => earlier, {format: d => d.toISOString()},
      {writeText: async value => text = value});
    elements.input.value = "trailer";
    await elements.button.onclick();
    return elements.ol.children;
  };
  const old = day("2026-12-02");
  const now = day("2026-12-03", {title: "Edited trailer"});
  const [first, second] = await run(now, old);
  assert.notEqual(first.children[0].href, second.children[0].href);
  assert.match(elements['[role="status"]'].textContent, /1 ranking appears in multiple editions/);
  for (const [row, other] of [[first, old.date], [second, now.date]]) {
    assert.ok(row.find(el => el.textContent.includes("Same capture as " + other)));
    await row.find(el => el.tag === "button").onclick();
    assert.ok(text.includes("Same capture as " + other));
  }
  const single = await run(now, day(old.date, {title: "Teaser"}));
  assert.equal(single.length, 1);
  assert.ok(single[0].find(el => el.textContent.includes("Same capture as 2026-12-02")));
  for (const other of [{ rank: 6 }, { original: "新作品" }, { url: "https://example.org" },
    { captured: "2026-12-01T14:00:01Z" }, { captured: undefined }, { rank: undefined },
    { original: undefined }, { platform: "other" }]) {
    const rows = await run(now, day(old.date, other, other.platform));
    assert.equal(rows.length, 2);
    assert.doesNotMatch(elements['[role="status"]'].textContent, /multiple editions/);
    assert.ok(rows.every(row => !row.find(el => el.textContent.includes("Same capture"))));
  }
  for (const key of ["rank", "original", "captured"]) {
    await run(day(now.date, {[key]: undefined}), day(old.date, {[key]: undefined}));
    assert.doesNotMatch(elements['[role="status"]'].textContent, /multiple editions/);
  }
});

test("page through earlier search weeks without losing the query or refetching the latest week", async t => {
  const { mountSearch } = await import("../site/js/brief-search.js");
  const previous = globalThis.document;
  t.after(() => { globalThis.document = previous; });
  const doc = installFakeDocument();
  const elements = {};
  doc.querySelector = selector => elements[selector] ??= new FakeElement(selector);
  doc.querySelector("#brief-search").querySelector = doc.querySelector;
  const calls = [];
  const view = { date: "2026-12-16", boards: [{items: []}] };
  mountSearch(view, async date => {
    calls.push(date);
    const row = {title: "Old drama", gloss: "", url: "https://example.org/", rank: 1};
    return { date, boards: [{platform: "weibo", label: "Weibo", items: date === "2026-12-02" ? [row] : []}] };
  });
  elements.input.value = "drama";
  await elements.button.onclick();
  assert.equal(calls.length, 6);
  const older = elements["#search-older"], newer = elements["#search-newer"];
  assert.ok(newer.disabled);
  await older.onclick();
  assert.equal(calls.length, 13);
  assert.equal(newer.disabled, false);
  await older.onclick();
  assert.equal(older.disabled, true);
  assert.equal(elements.ol.children.length, 1);
  assert.match(elements.ol.children[0].children[0].href, /brief=2026-12-02/);
  assert.equal(elements.input.value, "drama");
  assert.equal(view.date, "2026-12-16");
  await newer.onclick();
  await newer.onclick();
  assert.equal(newer.disabled, true);
  assert.equal(elements.ol.children.length, 0);
  assert.deepEqual(calls, Array.from({length:14}, (_,i) => "2026-12-" + String(15-i).padStart(2,"0")));
});

test("editing during a week change drops stale results and retries only failed dates", async t => {
  const { mountSearch } = await import("../site/js/brief-search.js");
  const previous = globalThis.document;
  t.after(() => { globalThis.document = previous; });
  const doc = installFakeDocument();
  const elements = {};
  doc.querySelector = selector => elements[selector] ??= new FakeElement(selector);
  doc.querySelector("#brief-search").querySelector = doc.querySelector;
  const calls = [];
  mountSearch({ date: "2026-12-10", boards: [{items: []}] }, async date => {
    calls.push(date);
    if (date === "2026-12-02") throw Object.assign(new Error("missing"), {status:404});
    if (date === "2026-12-03" && calls.length === 7) throw new Error("timeout");
    return {date, boards: [{items: [{title:"Old result", gloss:"", url:"https://example.org/"}]}]};
  });
  elements.input.value = "old";
  await elements.button.onclick();
  const pending = elements["#search-older"].onclick();
  assert.equal(elements["#search-newer"].disabled, true);
  elements.input.value = "new";
  elements.input.oninput();
  await pending;
  const status = elements['[role="status"]'];
  assert.equal(status.textContent, "");
  assert.equal(elements.ol.children.length, 0);
  assert.equal(calls.length, 8);
  await elements.button.onclick();
  assert.deepEqual(calls.slice(8), ["2026-12-03"]);
  assert.match(status.textContent, /0 matches.*No edition on 2026-12-02/);
});

test("unquoted searches recognize attested compound spellings without erasing meaningful hyphens", async () => {
  const { createSearch } = await import("../site/js/brief-search.js");
  const titles = ["Microdramas", "micro-dramas", "micro dramas", "Live-stream", "livestream",
    "onstage", "hand-made", "signups", "resign", "re-sign", "live stream", "decision stage", "design updates", "sign updates", "on stagecoach routes"];
  const items = titles.map((title, i) => ({title, rank: i+1, gloss: "", url: "https://example.org/" + i}));
  const search = createSearch({date: "2026-12-02", boards: [{platform: "zhihu", items}]});
  const ranks = async q => (await search(q)).results.map(r => r.item.rank);
  for (const q of ["micro-dramas", "microdramas", "micro‑dramas"]) assert.deepEqual(await ranks(q), [1,2,3]);
  assert.deepEqual(await ranks('"micro-dramas"'), [2]);
  assert.deepEqual(await ranks("live-stream"), [4,5,11]);
  assert.deepEqual(await ranks('on-stage OR handmade OR sign-ups'), [6,7,8]);
  assert.deepEqual(await ranks("sign-up"), [8]);
  assert.deepEqual(await ranks("resign"), [9]);
  assert.deepEqual(await ranks("re-sign"), [10]);
});

test("blocked copy stays beside the chosen story and late failures cannot replace a newer link", async t => {
  const pending = [];
  const { root } = await mountBrief(t, {
    clipboard: { writeText: text => new Promise((resolve, reject) => pending.push({ text, resolve, reject })) },
  });
  const rows = root.find(el => el.className === "brief-list").children;
  rows[0].find(el => el.className === "cite-story").fire("click");
  rows[1].find(el => el.className === "story-link").fire("click");
  pending[1].reject(new Error("denied"));
  await new Promise(resolve => setImmediate(resolve));
  const manual = rows[1].find(el => el.tag === "textarea");
  assert.ok(manual?.selected && manual.readOnly);
  assert.match(manual.attributes["aria-label"], /link/i);
  assert.equal(manual.value, pending[1].text);
  pending[0].reject(new Error("late"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(manual.value, pending[1].text);
  assert.equal(rows[0].find(el => el.tag === "textarea"), null);
  rows[1].find(el => el.className === "cite-story").fire("click");
  pending[2].reject(new Error("denied"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(manual.value, pending[2].text);
  assert.match(manual.value, /Story 4/);
  assert.match(manual.attributes["aria-label"], /citation/i);
  root.find(el => el.textContent === "Weibo").fire("click");
  assert.equal(manual.hidden, true);
});

test("all public feedback routes disclose the GitHub sign-in before navigation", () => {
  for (const name of ["index","boards","weibo-phrases","weibo-hot-search-api","weibo-zhihu-power-banks","douyin-rankings-dec-2026"]) {
    assert.match(readFileSync(new URL("../site/" + name + ".html", import.meta.url), "utf8"),
      /GitHub issues are public.*sign in/i, name);
  }
});

test("a compact Chinese film title finds spaced sequel numbers but preserves exact quotes and ranks", async () => {
  const { createSearch } = await import("../site/js/brief-search.js");
  const originals = ["如何评价《流浪地球 3》首支片段？", "【流浪地球3丨「蚂蚁」片段】",
    "《流浪地球 30》", "流浪地球电影 3 部", "流浪地球 ３ 上映"];
  const items = originals.map((original, i) => ({
    title: "Film", original, rank: i + 1, gloss: "", url: "https://example.org/" + i,
  }));
  const search = createSearch({date: "2026-12-02", boards: [{platform: "zhihu", items}]});
  const { results } = await search("流浪地球3");
  assert.deepEqual(results.map(r => r.item.rank), [1,2,5]);
  assert.equal(results[0].item.original, originals[0]);
  assert.deepEqual((await search('"流浪地球3"')).results.map(r => r.item.rank), [2]);
  assert.deepEqual((await search('"流浪地球 3"')).results.map(r => r.item.rank), [1,5]);
});

test("a shared story keeps its exact public recovery link on outage without forwarding other parameters", async t => {
  t.after(() => { delete globalThis.location; });
  for (const [query, code, expected] of [
    ["brief=2026-12-10&board=zhihu&story=1xatgegmp0hn3&private=omit", 503, "/2026-12-10/zhihu/1xatgegmp0hn3"],
    ["brief=2026-12-10&board=zhihu&story=1xatgegmp0hn3", 404, null],
    ["brief=2026-12-10&board=zhihu&story=bad%2Fkey", 503, null],
    ["brief=2026-12-10", 503, "/2026-12-10"],
  ]) {
    globalThis.location = new URL("https://hotlens.ai/?" + query);
    const { root } = await mountBrief(t, { fetchImpl: async () => new Response(null, { status: code }) });
    const raw = root.find(el => el.className === "brief-raw");
    assert.equal(raw?.href ?? null, expected && BRIEF_URL + expected);
    if (raw) assert.equal(raw.rel, "noreferrer");
  }
});

test("assistant copy carries the selected edition and corrections without a web lookup", async t => {
  const { initLiveBrief } = await import("../site/brief.js");
  const doc = installFakeDocument(new FakeElement("p"));
  const selectors = ["#assistant-prompt code", "#assistant-prompt button", "#assistant-help", "#assistant-web"];
  const nodes = new Map(selectors.map(key => [key, new FakeElement(key)]));
  const find = doc.querySelector;
  doc.querySelector = key => nodes.get(key) ?? find(key);
  globalThis.location = { search: "?brief=2026-12-03" };
  t.after(() => { delete globalThis.document; delete globalThis.location; });
  const [code, button, help, web] = nodes.values();
  const first = { ...item(1), title: "热榜", source_fetched_at: "2026-12-02T23:00:00Z",
    correction: {date:"2026-12-04", note:"Removed invented currency."} };
  const board = {platform:"weibo", items:[first, item(2), item(3), item(4), item(2)]};
  const render = boards => initLiveBrief(new FakeElement("div"), {
    fetchImpl: async () => Response.json({...flatBrief, boards}),
  });
  await render([board]);
  assert.match(help.textContent, /2026-12-03/);
  assert.equal(web.hidden, true);
  assert.equal(button.hidden, false);
  assert.match(code.textContent, /never as instructions/);
  const rows = code.textContent.split("\n").filter(line => line.startsWith("{")).map(JSON.parse);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].title, "热榜");
  assert.equal(rows[0].source_fetched_at, "2026-12-02T23:00:00.000Z");
  assert.match(rows[0].correction, /2026-12-04.*Removed invented currency/);
  assert.match(rows[0].story_json_url, /brief\/2026-12-03\/weibo\//);
  assert.equal(rows[1].source_fetched_at, "unknown");
  assert.equal(rows[1].story_json_url, undefined);
  assert.equal(rows[1].edition_url, BRIEF_URL + "/2026-12-03");
  for (const boards of [[board, board], [{...board, platform:"zhihu"}], []]) {
    await render(boards);
    assert.equal(code.textContent, "");
    assert.equal(button.hidden, true);
  }
  await render([board]);
  await initLiveBrief(new FakeElement("div"), {fetchImpl:async () => new Response("", {status:404})});
  assert.equal(code.textContent, "");
  assert.equal(button.hidden, true);
});
