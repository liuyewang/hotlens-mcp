import assert from "node:assert/strict";
import test from "node:test";
import worker from "../worker/src/index.ts";

const endpoint = "https://api.hotlens.ai/brief.xml";
const day = (age: number) => new Date(Date.now() + 8 * 3600000 - age * 86400000).toISOString().slice(0, 10);
function edition(date: string) {
  return { date, generated_at: date + "T01:10:00Z", boards: [{
    platform: "weibo", platform_en: "Weibo", items: [
      { rank: 2, title_en: "A & B <news>📰", url: "https://example.org/a?x=1&y=2" },
      { rank: 3, title_en: "Next story", url: "https://example.org/b" },
    ],
  }] };
}
function read(data: Record<string, unknown>, init?: RequestInit) {
  return worker.fetch(new Request(endpoint, init), {
    BRIEFS: { get: async (key: string) => data[key.slice(6)] ?? null },
  } as any, { waitUntil() {} });
}

test("RSS uses dated edition links and a sourced preview per board, skipping gaps", async () => {
  const res = await read({ [day(1)]: edition(day(1)), [day(3)]: edition(day(3)) });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type")!, /application\/rss\+xml/);
  const body = await res.text();
  assert.equal(body.match(/<item>/g)?.length, 2);
  for (const item of body.split("<item>").slice(1)) {
    assert.match(item.split("<description>")[1].slice(0, 60), /^&lt;p&gt;AI-translated\./);
  }
  assert.ok(body.indexOf(day(1)) < body.indexOf(day(3)));
  assert.ok(body.includes('<guid isPermaLink="true">https://hotlens.ai/?brief=' + day(1) + '#brief</guid>'));
  assert.ok(body.includes(new Date(day(1) + "T01:10:00Z").toUTCString()));
  assert.ok(body.includes("Weibo #2"));
  assert.ok(body.includes("https://example.org/a?x=1&amp;amp;y=2"));
  assert.ok(body.includes("A &amp;amp; B &amp;lt;news&amp;gt;📰"));
  assert.doesNotMatch(body, /Next story/);
});

test("RSS rejects unsafe links, invalid ranks, mismatched dates and empty editions", async () => {
  const bad = edition(day(1));
  bad.boards[0].items[0].url = "javascript:alert(1)";
  bad.boards[0].items[1].rank = -1;
  const invalid = { ...edition(day(3)), generated_at: "invalid" };
  const data = { [day(0)]: edition(day(1)), [day(1)]: bad, [day(2)]: { ...edition(day(2)), boards: [] }, [day(3)]: invalid };
  const res = await read(data);
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const good = edition(day(4));
  good.boards[0].items[0].title_en = "Test\x01 <img src=x>";
  const mixed = await (await read({ ...data, [day(4)]: good })).text();
  assert.equal(mixed.match(/<item>/g)?.length, 1);
  assert.doesNotMatch(mixed, /javascript:|\x01|<img|Invalid Date/);
});

test("polling readers reuse the public feed and detect corrections under stable edition IDs", async t => {
  let cached: Response | undefined;
  const original = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", { configurable: true, value: { default: {
    match: async () => cached?.clone(),
    put: async (_key: unknown, res: Response) => { cached = res; },
  } } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "caches", original);
    else Reflect.deleteProperty(globalThis, "caches");
  });
  const data = { [day(1)]: edition(day(1)) };
  const res = await read(data);
  const tag = res.headers.get("etag");
  assert.ok(tag);
  assert.equal(res.headers.get("cache-control"), "public, max-age=900");
  assert.ok(cached);
  // A zone-level browser TTL may replace the header on a cache hit.
  cached.headers.set("cache-control", "public, max-age=14400");
  cached.headers.set("age", "845");
  const hit = await read({});
  assert.equal(hit.headers.get("cache-control"), "public, max-age=900");
  assert.equal(hit.headers.get("age"), "845");
  assert.equal(hit.headers.get("etag"), tag);
  assert.equal(await hit.text(), await res.text());
  const unchanged = await read({}, { headers: { "If-None-Match": tag } });
  assert.equal(unchanged.status, 304);
  assert.equal(unchanged.headers.get("cache-control"), "public, max-age=900");
  assert.equal(await unchanged.text(), "");
  const head = await read({}, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("cache-control"), "public, max-age=900");
  assert.equal(await head.text(), "");
  cached = undefined;
  data[day(1)].boards[0].items[0].title_en = "Corrected";
  const changed = await read(data, { headers: { "If-None-Match": tag } });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.get("etag"), tag);
  assert.ok((await changed.text()).includes("Corrected"));
});

test("title-only readers see the first usable headline with its real board rank and edition date", async () => {
  const sample = edition(day(1));
  sample.boards.unshift({ platform: "missing", platform_en: "Missing", items: [] });
  const body = await (await read({ [day(1)]: sample })).text();
  assert.ok(body.includes(`<title>Weibo #2 · A &amp; B &lt;news&gt;📰 · ${day(1)}</title>`));
  assert.ok(body.includes(`<guid isPermaLink="true">https://hotlens.ai/?brief=${day(1)}#brief</guid>`));
});

test("the RSS preview pairs each English headline with its own safely encoded original when available", async () => {
  const sample = edition(day(1));
  Object.assign(sample.boards[0].items[0], { title: "原题 <b> & 新闻" });
  sample.boards.push({ platform: "zhihu", platform_en: "Zhihu", items: [
    { rank: 1, title_en: "Question", url: "https://example.org/q" },
  ] });
  const body = await (await read({ [day(1)]: sample })).text();
  assert.ok(body.includes('&lt;span lang=&quot;zh-Hans&quot;&gt;原题 &amp;lt;b&amp;gt; &amp;amp; 新闻&lt;/span&gt;'));
  assert.equal(body.match(/zh-Hans/g)?.length, 1);
  assert.match(body, /&lt;\/p&gt;\s+&lt;p&gt;Zhihu #1/);
  assert.doesNotMatch(body, /undefined|<b>/);
});

test("headline feeds keep distinct board links and cache entries without changing daily subscriptions", async t => {
  const cache = new Map<string,Response>();
  const original = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", { configurable: true, value: { default: {
    match: async (key: Request) => cache.get(key.url)?.clone(),
    put: async (key: Request, res: Response) => { cache.set(key.url, res); },
  } } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "caches", original);
    else Reflect.deleteProperty(globalThis, "caches");
  });
  const sample = edition(day(1));
  sample.boards.push({ platform: "douyin", platform_en: "Douyin", items: [
    { rank: 1, title_en: "Video", url: "https://example.org/video" },
  ] });
  const daily = await read({ [day(1)]: sample });
  const run = (init?: RequestInit) => worker.fetch(
    new Request("https://api.hotlens.ai/headlines.xml", init),
    { BRIEFS: { get: async (key: string) => key === "brief:" + day(1) ? sample : null } } as any, { waitUntil() {} });
  const response = await run({ headers: { "If-None-Match": daily.headers.get("etag")! } });
  assert.equal(response.status, 200);
  const xml = await response.text();
  assert.equal(xml.match(/<item>/g)?.length, 2);
  assert.ok(xml.includes('<atom:link href="https://api.hotlens.ai/headlines.xml"'));
  for (const board of sample.boards) {
    assert.ok(xml.includes(`<guid isPermaLink="true">https://hotlens.ai/?brief=${day(1)}&amp;board=${board.platform}#brief</guid>`));
  }
  assert.ok(xml.includes("<title>Douyin #1 · Video"));
  assert.doesNotMatch(xml, /Next story/);
  assert.equal((await run({ headers: { "If-None-Match": response.headers.get("etag")! } })).status, 304);
  assert.equal(await (await run({ method: "HEAD" })).text(), "");
  assert.equal(cache.size, 2);
  assert.equal((await daily.text()).match(/<item>/g)?.length, 1);
});

test("a brief read failure cannot become a missing edition, stale fallback or partial cached feed", async t => {
  let writes = 0;
  const original = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", { configurable: true, value: { default: {
    match: async () => undefined, put: async () => { writes++; },
  } } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "caches", original);
    else Reflect.deleteProperty(globalThis, "caches");
  });
  const latest = day(0), previous = day(1);
  const call = (path: string, get?: (key: string) => Promise<unknown>, method = "GET") =>
    worker.fetch(new Request("https://api.hotlens.ai/" + path, { method }),
      (get ? { BRIEFS: { get } } : {}) as any, { waitUntil() {} });
  const failed = async (key: string) => {
    if (key === "brief:" + latest) throw Error("private storage detail");
    return key === "brief:" + previous ? edition(previous) : null;
  };
  for (const path of ["brief/" + latest, "brief", "brief.xml", "headlines.xml", "brief/" + latest + "/weibo/abc"]) {
    for (const get of [failed, undefined, async () => edition(day(8))]) {
      const response = await call(path, get);
      assert.equal(response.status, 503, path);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.doesNotMatch(await response.text(), /private storage detail/);
    }
  }
  for (const path of ["brief.xml","headlines.xml"]) {
    const head = await call(path, failed, "HEAD");
    assert.equal(head.status, 503);
    assert.equal(await head.text(), "");
  }
  assert.equal(writes, 0);
  const gap = async (key: string) => key === "brief:" + previous ? edition(previous) : null;
  assert.equal((await call("brief/" + latest, gap)).status, 404);
  const fallback = await (await call("brief", gap)).json() as any;
  assert.equal(fallback.date, previous);
  assert.equal(fallback.age_days, 1);
  const recovered = async (key: string) => key === "brief:" + latest ? edition(latest) : gap(key);
  for (const path of ["brief.xml","headlines.xml"]) {
    const response = await call(path, recovered);
    assert.equal(response.status, 200);
    assert.equal((await response.text()).match(/<item>/g)?.length, 2);
  }
  assert.equal(writes, 2);
});

test("RSS carries dated corrections beyond the preview, confined to the right board", async () => {
  const sample = edition(day(1));
  const captured = day(2) + "T14:00:06.100Z";
  Object.assign(sample.boards[0].items[0], { source_fetched_at: captured });
  Object.assign(sample.boards[0].items[1], { correction: {
    date: day(0), note: 'Changed <one> & two.', reviewer: "PRIVATE",
  } });
  sample.boards.push({ platform: "zhihu", platform_en: "Zhihu", items: [
    { rank: 1, title_en: "Another preview", url: "https://example.org/q" },
  ] });
  Object.assign(sample.boards[1].items[0], { source_fetched_at: day(0) + "T00:00:00Z",
    correction: { date: day(2), note: "INVALID" } });
  const daily = await (await read({ [day(1)]: sample })).text();
  const split = await (await worker.fetch(new Request("https://api.hotlens.ai/headlines.xml"), {
    BRIEFS: { get: async (key: string) => key === "brief:" + day(1) ? sample : null },
  } as any, { waitUntil() {} })).text();
  const [, weibo, zhihu] = split.split("<item>");
  for (const xml of [daily, weibo]) {
    assert.ok(xml.includes("Captured " + captured));
    assert.ok(xml.includes("Correction " + day(0) + " · Weibo #3"));
    assert.ok(xml.includes("Changed &amp;lt;one&amp;gt; &amp;amp; two."));
    assert.ok(xml.includes("https://api.hotlens.ai/brief/" + day(1)));
    assert.doesNotMatch(xml, /PRIVATE|INVALID|Next story/);
  }
  // A plain-text reader discards href attributes and may truncate correction details.
  const prefix = weibo.split("<description>")[1].replace(/&lt;.*?&gt;/g, " ").replace(/\s+/g, " ").slice(0, 160);
  assert.ok(prefix.includes("Captured " + captured));
  assert.ok(prefix.includes("Board corrections: 1"));
  assert.ok(prefix.includes("https://api.hotlens.ai/brief/" + day(1)));
  assert.equal(weibo.split("Captured " + captured).length, 2);
  assert.doesNotMatch(zhihu, /[Cc]orrection|Weibo|Changed|INVALID/);
  assert.ok(zhihu.includes("Capture time unknown"));
  assert.doesNotMatch(weibo, /Capture time unknown/);
});
