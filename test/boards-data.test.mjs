import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  PAGE_SIZE,
  SNAPSHOT_BASE,
  safeHttpsUrl,
  normalizeSnapshot,
  filterItems,
  fetchCategory,
} from "../site/js/boards-api.js";

const manifest = JSON.parse(
  readFileSync(new URL("../site/boards-manifest.json", import.meta.url), "utf8"),
);

const DOUYIN = "DpQvNABoNE"; // ent, video, ranked: true
const WECHAT = "WxPub00001"; // ent, publication, ranked: false

test("PAGE_SIZE and snapshot base are fixed public constants", () => {
  assert.equal(PAGE_SIZE, 12);
  assert.equal(SNAPSHOT_BASE, "https://api.hotlens.ai/v1/snapshot");
});

test("safeHttpsUrl accepts clean HTTPS and rejects every non-web scheme", () => {
  assert.equal(safeHttpsUrl("https://example.com/a?b=1"), "https://example.com/a?b=1");
  assert.equal(safeHttpsUrl("https://user:pass@example.com/x"), undefined);
  assert.equal(safeHttpsUrl("http://example.com/x"), undefined);
  assert.equal(safeHttpsUrl("javascript:alert(1)"), undefined);
  assert.equal(safeHttpsUrl("data:text/html,<script>"), undefined);
  assert.equal(safeHttpsUrl("mailto:a@example.com"), undefined);
  assert.equal(safeHttpsUrl("/relative/path"), undefined);
  assert.equal(safeHttpsUrl("not a url"), undefined);
  assert.equal(safeHttpsUrl(42), undefined);
  assert.equal(safeHttpsUrl(null), undefined);
});

function richBoard(overrides = {}) {
  return {
    hashid: DOUYIN,
    source_fetched_at: "2026-12-03T02:00:00.000Z",
    stale: false,
    degraded: false,
    items: [
      {
        rank: 1,
        title: "<img src=x onerror=alert(1)>",
        url: "https://example.com/video/1",
        description: "Beta note",
        platform: "douyin",
        published_at: "2026-12-03T01:00:00.000Z",
        duration_sec: 60,
        interactions: { views: "1131万", likes: "3.6万" },
        thumbnail: "https://example.com/cover.webp",
      },
      { title: "js injection", url: "javascript:alert(1)" },
      { title: "data injection", url: "data:text/html,foo" },
      { title: "mailto row", url: "mailto:a@example.com" },
      { title: "relative row", url: "/relative/path" },
      {
        title: "bad image only",
        url: "https://example.com/img/row",
        thumbnail: "javascript:alert(2)",
      },
      {
        title: "invalid published time",
        url: "https://example.com/time/row",
        published_at: "not-a-timestamp",
      },
      {
        title: "zero duration row",
        url: "https://example.com/zero/row",
        duration_sec: 0,
      },
      { title: "", url: "https://example.com/empty/title" },
    ],
    ...overrides,
  };
}

function snapshotEnvelope(boards) {
  return { data: { category: "ent", generated_at: "2026-12-03T02:30:00.000Z", boards } };
}

test("normalizeSnapshot joins by hashid, keeps one valid row, drops unsafe and incomplete rows", () => {
  const view = normalizeSnapshot(snapshotEnvelope([richBoard()]), manifest, "ent");

  assert.equal(view.boards.length, 1);
  const board = view.boards[0];
  assert.equal(board.hashid, DOUYIN);
  assert.equal(board.label, "Douyin");
  assert.equal(board.ranked, true);

  const item = board.items[0];
  assert.equal(item.title, "<img src=x onerror=alert(1)>");
  assert.equal(item.url, "https://example.com/video/1");
  assert.equal(item.description, "Beta note");
  assert.equal(item.platform, "douyin");
  assert.equal(item.publishedAt, "2026-12-03T01:00:00.000Z");
  assert.equal(item.capturedAt, "2026-12-03T02:00:00.000Z");
  assert.equal(item.durationSec, 60);
  assert.deepEqual(item.interactions, { views: "1131万", likes: "3.6万" });
  assert.equal(item.thumbnail, "https://example.com/cover.webp");
  assert.equal(item.rank, 1);

  const urls = board.items.map((entry) => entry.url);
  assert.equal(urls.some((u) => u.startsWith("javascript:")), false);
  assert.equal(urls.some((u) => u.startsWith("data:")), false);
  assert.equal(urls.some((u) => u.startsWith("mailto:")), false);
  assert.equal(urls.some((u) => u.startsWith("/")), false);

  const badImage = board.items.find((entry) => entry.title === "bad image only");
  assert.equal(badImage.thumbnail, undefined);

  const badTime = board.items.find((entry) => entry.title === "invalid published time");
  assert.equal(badTime.publishedAt, undefined);

  const zeroDuration = board.items.find((entry) => entry.title === "zero duration row");
  assert.equal(zeroDuration.durationSec, undefined);
});

test("Captured time is never copied from Published, even when fetched time is absent", () => {
  const board = richBoard({ source_fetched_at: null });
  const view = normalizeSnapshot(snapshotEnvelope([board]), manifest, "ent");
  const item = view.boards[0].items[0];
  assert.equal(item.publishedAt, "2026-12-03T01:00:00.000Z");
  assert.equal(item.capturedAt, undefined);
});

test("extra is preserved alongside description and interaction views without overwriting", () => {
  const board = richBoard();
  board.items[0] = {
    rank: 1,
    title: "Mixed row",
    url: "https://example.com/mixed",
    description: "Description note",
    extra: "Extra context line",
    interactions: { views: "1131万", likes: "3.6万" },
  };
  const view = normalizeSnapshot(snapshotEnvelope([board]), manifest, "ent");
  const item = view.boards[0].items[0];
  assert.equal(item.description, "Description note");
  assert.equal(item.extra, "Extra context line");
  assert.deepEqual(item.interactions, { views: "1131万", likes: "3.6万" });
});

test("an empty or non-string extra is omitted rather than fabricated", () => {
  const board = richBoard();
  board.items[0] = {
    rank: 1,
    title: "Bare row",
    url: "https://example.com/bare",
    extra: "   ",
  };
  const boardTwo = richBoard();
  boardTwo.items[0] = {
    rank: 1,
    title: "Numeric extra",
    url: "https://example.com/numeric",
    extra: 12345,
  };
  const view = normalizeSnapshot(snapshotEnvelope([board, boardTwo]), manifest, "ent");
  assert.equal(view.boards[0].items[0].extra, undefined);
  assert.equal(view.boards[1].items[0].extra, undefined);
});

test("non-ranked boards carry no rank number despite an upstream rank field", () => {
  const board = {
    hashid: WECHAT,
    source_fetched_at: "2026-12-03T02:00:00.000Z",
    items: [
      { rank: 7, title: "WeChat post", url: "https://example.com/wechat/1" },
    ],
  };
  const view = normalizeSnapshot(snapshotEnvelope([board]), manifest, "ent");
  assert.equal(view.boards[0].ranked, false);
  assert.deepEqual(Object.keys(view.boards[0].items[0]).sort(), [
    "capturedAt",
    "title",
    "url",
  ]);
});

test("payload boards unknown to the public manifest are not surfaced", () => {
  const board = richBoard({ hashid: "zzunknown0000" });
  const view = normalizeSnapshot(snapshotEnvelope([board]), manifest, "ent");
  assert.deepEqual(view.boards, []);
});

test("freshness maps stale, degraded, fresh, and unknown explicitly", () => {
  const fresh = normalizeSnapshot(
    snapshotEnvelope([richBoard({ stale: false, degraded: false })]),
    manifest,
    "ent",
  );
  assert.equal(fresh.boards[0].status, "fresh");

  const stale = normalizeSnapshot(
    snapshotEnvelope([richBoard({ stale: true, degraded: false })]),
    manifest,
    "ent",
  );
  assert.equal(stale.boards[0].status, "stale");

  const degraded = normalizeSnapshot(
    snapshotEnvelope([richBoard({ stale: false, degraded: true })]),
    manifest,
    "ent",
  );
  assert.equal(degraded.boards[0].status, "degraded");

  const unknown = normalizeSnapshot(
    snapshotEnvelope([richBoard({ source_fetched_at: null, stale: undefined, degraded: undefined })]),
    manifest,
    "ent",
  );
  assert.equal(unknown.boards[0].status, "unknown");
});

test("nested availability.status drives freshness when top-level flags are absent", () => {
  const nestedStale = normalizeSnapshot(
    snapshotEnvelope([richBoard({ stale: undefined, degraded: undefined, availability: { status: "stale" } })]),
    manifest,
    "ent",
  );
  assert.equal(nestedStale.boards[0].status, "stale");

  const nestedDegraded = normalizeSnapshot(
    snapshotEnvelope([richBoard({ stale: undefined, degraded: undefined, availability: { status: "fresh", degraded: true } })]),
    manifest,
    "ent",
  );
  assert.equal(nestedDegraded.boards[0].status, "degraded");

  const unavailable = normalizeSnapshot(
    snapshotEnvelope([richBoard({ stale: undefined, degraded: undefined, availability: { status: "unavailable" } })]),
    manifest,
    "ent",
  );
  assert.equal(unavailable.boards[0].status, "degraded");

  const nestedFresh = normalizeSnapshot(
    snapshotEnvelope([richBoard({ stale: undefined, degraded: undefined, availability: { status: "fresh" } })]),
    manifest,
    "ent",
  );
  assert.equal(nestedFresh.boards[0].status, "fresh");
});

test("a captured timestamp alone does not default an unflagged board to fresh", () => {
  const board = richBoard({ stale: undefined, degraded: undefined, availability: undefined });
  delete board.stale;
  delete board.degraded;
  const view = normalizeSnapshot(snapshotEnvelope([board]), manifest, "ent");
  assert.equal(view.boards[0].status, "unknown");
});

test("filterItems matches title, description, and case-insensitive platform; empty query keeps all", () => {
  const rows = [{ title: "Alpha", description: "Beta", platform: "douyin" }];
  assert.equal(filterItems(rows, "beta").length, 1);
  assert.equal(filterItems(rows, "gamma").length, 0);
  assert.equal(filterItems(rows, "ALPHA").length, 1);
  assert.equal(filterItems(rows, "").length, 1);
  assert.equal(filterItems(rows, "  ").length, 1);
});

test("fetchCategory returns parsed JSON on a successful GET", async () => {
  const body = { data: { boards: [] } };
  const fetchImpl = async (url, options) => {
    assert.equal(url, `${SNAPSHOT_BASE}/ent?boards=50`);
    assert.equal(options.headers.accept, "application/json");
    return { ok: true, json: async () => body };
  };
  const result = await fetchCategory("ent", { fetchImpl });
  assert.equal(result, body);
});

test("fetchCategory rejects with HTTP status when the response is not ok", async () => {
  const fetchImpl = async () => ({ ok: false, status: 500 });
  await assert.rejects(() => fetchCategory("ent", { fetchImpl }), /HTTP 500/);
});

test("fetchCategory rejects on external signal abort with an abort message", async () => {
  const fetchImpl = (_url, options) =>
    new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () =>
        reject(new Error("The operation was aborted")),
      );
    });
  const controller = new AbortController();
  const promise = fetchCategory("ent", { fetchImpl, signal: controller.signal });
  controller.abort();
  await assert.rejects(() => promise, /abort/i);
});

test("fetchCategory never calls fetch when the signal was already aborted", async () => {
  const controller = new AbortController();
  const reason = new Error("aborted before start");
  controller.abort(reason);
  let called = false;
  const fetchImpl = async () => {
    called = true;
    return { ok: true, json: async () => ({}) };
  };
  await assert.rejects(
    () => fetchCategory("ent", { fetchImpl, signal: controller.signal }),
    (error) => error === reason,
  );
  assert.equal(called, false);
});

test("fetchCategory rejects with the supplied reason on a pre-aborted signal", async () => {
  const controller = new AbortController();
  controller.abort("pre-aborted reason");
  const fetchImpl = async () => ({ ok: true, json: async () => ({}) });
  await assert.rejects(
    () => fetchCategory("ent", { fetchImpl, signal: controller.signal }),
    (error) => error === "pre-aborted reason",
  );
});

test("fetchCategory rejects with a timeout message when the response never arrives", async () => {
  const fetchImpl = (_url, options) =>
    new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () =>
        reject(options.signal.reason instanceof Error ? options.signal.reason : new Error("aborted")),
      );
    });
  await assert.rejects(
    () => fetchCategory("ent", { fetchImpl, timeoutMs: 5 }),
    /timeout/i,
  );
});

const TIEBA = "Om4ejxvxEN";
const topic = "http://tieba.baidu.com/hottopic/browse/hottopic";
const topicUrl = topic + "?topic_name=%E8%B4%B4+%2F&topic_id=28385529&tag=a&tag=b";

test("Tieba topics upgrade only the item scheme and leave the snapshot untouched", () => {
  const item = Object.freeze({ title: "Topic", url: topicUrl, thumbnail: topicUrl });
  const payload = { boards: [{ hashid: TIEBA, items: [item] }] };
  const [result] = normalizeSnapshot(payload, manifest, "community").boards[0].items;
  assert.equal(result?.url, topicUrl.replace("http:", "https:"));
  assert.equal(result.thumbnail, undefined);
  assert.equal(item.url, topicUrl);
  assert.equal(safeHttpsUrl(topicUrl), undefined);
});

test("Tieba HTTP exception rejects lookalikes, credentials, ports, invalid IDs and other boards", () => {
  const invalid = [
    ...["tieba.baidu.com.example.org", "evil.tieba.baidu.com", "tieba.baidu.com@evil.org",
      "user:pass@tieba.baidu.com", "@tieba.baidu.com", "tieba.baidu.com:8080", "tieba.baidu.com:443"]
      .map((host) => topicUrl.replace("tieba.baidu.com", host)),
    topicUrl.replace("/browse/", "/other/"),
    topicUrl.replace("/browse/", "/x/../browse/"),
    topicUrl.replace("http:", "ftp:"),
    ...["", "id=1", "topic_id=", "topic_id=0", "topic_id=-1", "topic_id=2x",
      "topic_id=1&topic_id=2", "topic_id=1&%74opic_id=3"].map((query) => topic + "?" + query),
  ];
  const entry = (url) => ({ title: "Topic", url });
  const payload = { boards: [
    { hashid: TIEBA, items: invalid.map(entry) },
    { hashid: DOUYIN, items: [entry(topicUrl)] },
  ] };
  assert.deepEqual(normalizeSnapshot(payload, manifest).boards.map((b) => b.items), [[], []]);
});

const officialLinks = [
  [TIEBA, topicUrl],
  ["X12owXzvNV", "http://www.xueqiu.com/123/456?ref=a%20b"],
  ["YqoXVNzdOD", "http://www.nbd.com.cn/articles/2026-01-02/123.html"],
  ["x9oz0gndXb", "http://epaper.oeeee.com/epaper/A/html/2026-01/02/content_123.htm#article"],
];

for (const [hashid, url] of officialLinks) {
  test(`only the matching official article URL upgrades on ${hashid}`, () => {
    const host = new URL(url).hostname;
    const urls = [
      ...officialLinks.map(([, link]) => link),
      url.replace(host, host + ".evil.org"),
      url.replace(host, "user@" + host),
      url.replace(host, host + ":8080"),
      url.replace(host, host + "/extra"),
      url.replace(/([?#]|$)/, "/more$1"),
    ];
    const items = urls.map((url) => ({ title: "Article", url }));
    const result = normalizeSnapshot({ boards: [{ hashid, items }] }, manifest);
    assert.deepEqual(result.boards[0].items.map((item) => item.url), [url.replace("http:", "https:")]);
  });
}
