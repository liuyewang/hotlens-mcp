import test from "node:test";
import assert from "node:assert/strict";
import { checkBoardReading } from "../ops/lib/check-board-reading.mjs";

const captured = "2026-12-16T00:00:00.000Z";
const row = { rank: 1, title: "头条", url: "https://example.org/1", source_fetched_at: captured };
const translated = { ...row, title_en: "Headline", gloss: "Context.",
  correction: { date: "2026-12-16", note: "Updated." } };
const day = { generated_at: "2026-12-16T01:00:00Z", boards: [{ platform: "zhihu", items: [translated] }] };
const check = (items, edition = day) => checkBoardReading(edition, "zhihu", items);

test("release checks require exact translations, glosses and correction notices", () => {
  assert.deepEqual(check([translated]), { rows: 1, translated: 1, corrected: 1 });
  for (const key of ["title_en", "gloss", "correction"]) {
    assert.throws(() => check([{ ...translated, [key]: undefined }]), assert.AssertionError);
  }
  assert.throws(() => check([]), assert.AssertionError);
});

test("release checks reject carried-over English even when title, URL and rank recur", () => {
  const late = { ...row, source_fetched_at: "2026-12-16T12:00:00.000Z" };
  assert.deepEqual(check([late]), { rows: 1, translated: 0, corrected: 0 });
  assert.throws(() => check([{ ...translated, ...late }]), assert.AssertionError);
  for (const changed of [{ platform: "weibo", items: [translated] },
      { platform: "zhihu", items: [translated, translated] }]) {
    assert.throws(() => check([translated], { ...day, boards: [changed] }), assert.AssertionError);
  }
  assert.throws(() => check([{ ...row, source_fetched_at: null }]), assert.AssertionError);
});
