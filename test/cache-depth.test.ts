import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchOne, resetCacheForTests } from "../src/sources/registry.js";
import { makeItem, type SourceAdapter } from "../src/sources/types.js";

function fakeBoard(label: string, total: number, counter: { calls: number }): SourceAdapter {
  return {
    id: `fake-${label}`,
    label,
    requiresCookie: false,
    async fetch(): Promise<ReturnType<typeof makeItem>[]> {
      counter.calls += 1;
      return Array.from({ length: total }, (_, i) => makeItem("weibo", i + 1, `${label} ${i + 1}`, `https://example.com/${i}`));
    },
  };
}

test("a board fetched shallow is cached at its full depth, not the requested one", async () => {
  resetCacheForTests();
  const counter = { calls: 0 };
  const adapter = fakeBoard("full", 50, counter);

  const first = await fetchOne(adapter, 5);
  assert.equal(first.items.length, 5);
  assert.equal(first.fromCache, false);

  // Asking for more than was requested the first time must be served from the
  // cache the source already paid for — this is the billing bug: the aggregator
  // returns the whole board, so a 5-item request used to leave 45 items on the
  // floor and charge again for a 20-item one.
  const second = await fetchOne(adapter, 20);
  assert.equal(second.items.length, 20);
  assert.equal(second.fromCache, true);
  assert.equal(counter.calls, 1);
});

test("asking for less than the cached depth still hits the cache", async () => {
  resetCacheForTests();
  const counter = { calls: 0 };
  const adapter = fakeBoard("narrow", 50, counter);

  await fetchOne(adapter, 30);
  const narrow = await fetchOne(adapter, 3);
  assert.equal(narrow.items.length, 3);
  assert.equal(narrow.fromCache, true);
  assert.equal(counter.calls, 1);
});

test("a source that cannot deliver the depth is asked again, not pretended", async () => {
  resetCacheForTests();
  const counter = { calls: 0 };
  const adapter = fakeBoard("thin", 4, counter);

  await fetchOne(adapter, 10);
  const again = await fetchOne(adapter, 10);
  // Only 4 exist; a second call is unavoidable and honest, not a cache lie.
  assert.equal(again.items.length, 4);
  assert.equal(again.fromCache, false);
  assert.equal(counter.calls, 2);
});
