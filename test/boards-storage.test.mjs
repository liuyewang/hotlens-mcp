import assert from "node:assert/strict";
import test from "node:test";
import { FakeElement } from "./helpers/fake-dom.mjs";
import { createFavoritesStore, FAVORITES_STORAGE_KEY } from "../site/js/boards-storage.js";

function fakeStorage(initial = []) {
  const map = new Map();
  if (initial.length) map.set(FAVORITES_STORAGE_KEY, JSON.stringify(initial));
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
  };
}

function savedItem(overrides = {}) {
  return {
    title: "Saved headline",
    url: "https://example.com/saved/1",
    platform: "bilibili",
    description: "A saved note",
    capturedAt: "2026-12-03T02:00:00.000Z",
    publishedAt: "2026-12-03T01:00:00.000Z",
    durationSec: 45,
    interactions: { views: "1.2万" },
    thumbnail: "https://example.com/cover.webp",
    accountId: "should-not-persist",
    ...overrides,
  };
}

test("save persists title, link, platform, snapshot, savedAt and Captured; strips account and image fields", () => {
  const storage = fakeStorage();
  const status = new FakeElement("p");
  const store = createFavoritesStore({ storage, statusElement: status });

  assert.equal(store.persistent, true);
  assert.equal(store.toggle(savedItem()), "saved");
  assert.equal(store.has("https://example.com/saved/1"), true);

  const persisted = JSON.parse(storage.map.get(FAVORITES_STORAGE_KEY));
  assert.equal(persisted.length, 1);
  const record = persisted[0];
  assert.equal(record.title, "Saved headline");
  assert.equal(record.url, "https://example.com/saved/1");
  assert.equal(record.platform, "bilibili");
  assert.ok(record.snapshot, "item snapshot retained");
  assert.equal(record.snapshot.capturedAt, "2026-12-03T02:00:00.000Z");
  assert.ok(record.savedAt, "savedAt stamped on save");
  assert.equal(record.accountId, undefined);
  assert.equal(record.snapshot.accountId, undefined);
  assert.equal(record.snapshot.thumbnail, undefined, "image URL is not persisted");
});

test("corrupt JSON degrades to session-only favorites without throwing", () => {
  const storage = fakeStorage();
  storage.map.set(FAVORITES_STORAGE_KEY, "{not valid json");
  const status = new FakeElement("p");
  const store = createFavoritesStore({ storage, statusElement: status });

  assert.equal(store.persistent, false);
  assert.equal(store.toggle(savedItem()), "saved");
  assert.equal(store.list().length, 1);
  assert.match(status.textContent, /Saved for this session only; browser storage is unavailable\./);
});

test("getItem security throw degrades to memory favorites and announces the session-only warning", () => {
  const storage = {
    getItem() { throw Object.assign(new Error("denied"), { name: "SecurityError" }); },
    setItem() {},
  };
  const status = new FakeElement("p");
  const store = createFavoritesStore({ storage, statusElement: status });

  assert.equal(store.persistent, false);
  store.toggle(savedItem());
  assert.equal(store.list().length, 1);
  assert.match(status.textContent, /session only/i);
});

test("setItem QuotaExceededError degrades after the first save, memory keeps the favorite", () => {
  const storage = fakeStorage();
  storage.setItem = () => { throw Object.assign(new Error("quota full"), { name: "QuotaExceededError" }); };
  const status = new FakeElement("p");
  const store = createFavoritesStore({ storage, statusElement: status });

  assert.equal(store.persistent, true, "read succeeded before the quota error");
  store.toggle(savedItem());
  assert.equal(store.persistent, false);
  assert.equal(store.list().length, 1);
  assert.match(status.textContent, /session only/i);
});

test("setItem generic security error degrades to session-only memory", () => {
  const storage = fakeStorage();
  storage.setItem = () => { throw new Error("security write blocked"); };
  const status = new FakeElement("p");
  const store = createFavoritesStore({ storage, statusElement: status });

  store.toggle(savedItem());
  assert.equal(store.persistent, false);
  assert.equal(store.list().length, 1);
  assert.match(status.textContent, /session only/i);
});

test("clear stays a no-op until explicit confirmation, then removes memory favorites", () => {
  let calls = 0;
  const confirmImpl = () => { calls += 1; return calls === 1 ? false : true; };
  const storage = fakeStorage();
  const store = createFavoritesStore({ storage, confirm: confirmImpl });

  store.toggle(savedItem());
  store.clear(false);
  assert.equal(store.list().length, 1, "unconfirmed clear keeps favorites");

  store.clear(true);
  assert.equal(store.list().length, 0, "confirmed clear removes favorites");
});

test("toggle off removes the favorite without restamping a savedAt", () => {
  const storage = fakeStorage();
  const store = createFavoritesStore({ storage });
  store.toggle(savedItem());
  const savedAt = store.list()[0].savedAt;

  assert.equal(store.toggle(savedItem()), "removed");
  assert.equal(store.list().length, 0);
  assert.ok(savedAt, "first save stamped a time");
  const persisted = JSON.parse(storage.map.get(FAVORITES_STORAGE_KEY));
  assert.equal(persisted.length, 0);
});

test("invalid or non-HTTPS URL never enters the favorites map", () => {
  const storage = fakeStorage();
  const store = createFavoritesStore({ storage });
  const result = store.toggle({ title: "Bad", url: "javascript:alert(1)" });
  assert.equal(result, "invalid");
  assert.equal(store.list().length, 0);
});

test("hydrated records are sanitized with the same whitelist and never write back stripped fields", () => {
  const polluted = {
    title: "Legacy headline",
    url: "https://example.com/legacy/1",
    platform: "weibo",
    accountId: "leak-123",
    thumbnail: "https://example.com/old-cover.webp",
    snapshot: { description: "Legacy note", accountId: "nested-leak", thumbnail: "https://example.com/nested.webp" },
    savedAt: "2026-12-03T03:00:00.000Z",
    capturedAt: "2026-12-03T02:00:00.000Z",
  };
  const storage = fakeStorage([polluted]);
  const store = createFavoritesStore({ storage });

  const record = store.list()[0];
  assert.ok(record, "valid legacy record kept");
  assert.equal(record.title, "Legacy headline");
  assert.equal(record.accountId, undefined);
  assert.equal(record.snapshot.accountId, undefined);
  assert.equal(record.snapshot.thumbnail, undefined);

  // Trigger a write-back; stripped fields must not return to storage.
  store.toggle({ title: "Second", url: "https://example.com/legacy/2" });
  const persisted = JSON.parse(storage.map.get(FAVORITES_STORAGE_KEY));
  for (const entry of persisted) {
    assert.equal(entry.accountId, undefined);
    assert.equal(entry.snapshot.accountId, undefined);
    assert.equal(entry.snapshot.thumbnail, undefined);
  }
});

test("hydrated record missing a valid title is discarded", () => {
  const storage = fakeStorage([{ url: "https://example.com/1", savedAt: "2026-12-03T03:00:00.000Z" }]);
  const store = createFavoritesStore({ storage });
  assert.equal(store.list().length, 0);
});

test("hydrated record missing savedAt is discarded", () => {
  const storage = fakeStorage([{ title: "No time", url: "https://example.com/1" }]);
  const store = createFavoritesStore({ storage });
  assert.equal(store.list().length, 0);
});

test("hydrated record with non-object snapshot is kept but snapshot sanitized to empty", () => {
  const storage = fakeStorage([
    { title: "X", url: "https://example.com/1", savedAt: "2026-12-03T03:00:00.000Z", snapshot: "corrupt" },
  ]);
  const store = createFavoritesStore({ storage });
  assert.equal(store.list().length, 1);
  assert.deepEqual(store.list()[0].snapshot, {});
});

test("hydrated non-HTTPS record is discarded", () => {
  const storage = fakeStorage([
    { title: "Bad", url: "javascript:alert(1)", savedAt: "2026-12-03T03:00:00.000Z" },
  ]);
  const store = createFavoritesStore({ storage });
  assert.equal(store.list().length, 0);
});

test("existing homepage saves survive hydration and can be removed separately", () => {
  const a = savedItem({ url: "https://www.cyzone.cn", savedAt: "2026-12-16T01:00:00Z" });
  const b = { ...a, title: "Other headline" };
  const storage = fakeStorage([a]);
  const first = createFavoritesStore({ storage });
  assert.equal(first.toggle(b), "saved");
  const next = createFavoritesStore({ storage });
  assert.equal(next.list().length, 2);
  assert.equal(next.toggle(a), "removed");
  assert.equal(next.list()[0].title, b.title);
});

test("favorites cannot assign a position to an unranked or malformed observation", () => {
  for (const rank of [undefined, 0, -1, 2.5, "2", true, {}, Number.MAX_SAFE_INTEGER + 1]) {
    const storage = fakeStorage();
    createFavoritesStore({ storage }).toggle(savedItem({ boardLabel: "News", rank }));
    const [record] = createFavoritesStore({ storage }).list();
    assert.equal(record.snapshot.boardLabel, "News");
    assert.equal(record.snapshot.rank, undefined);
  }
});
