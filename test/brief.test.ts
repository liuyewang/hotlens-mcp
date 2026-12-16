import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "hotlens-brief-"));
process.env.HOTLENS_BRIEF_DIR = dir;

const { saveBriefs, loadBriefs, listBriefDates, flattenBrief, observationKey, loadBriefIndex, loadNewestBriefIndex } = await import("../src/brief/store.js");

const day = {
  date: "2026-12-02",
  generated_at: "2026-12-02T09:10:00.000Z",
  model: "deepseek-chat",
  boards: [
    {
      platform: "weibo",
      platform_en: "Weibo Hot Search",
      date: "2026-12-02",
      generated_at: "2026-12-02T09:10:00.000Z",
      model: "deepseek-chat",
      items: [
        { rank: 1, source_fetched_at: "2026-12-02T08:00:00Z", title: "巴菲特去世", url: "https://example.com/a", title_en: "Buffett has died", gloss: "A headline claiming the investor has died." },
        { rank: 2, title: "苹果新旗舰", url: "https://example.com/b", heat: "1.2M", title_en: "Apple's new flagship", gloss: "Sales claim about Apple's latest phone." },
      ],
    },
    {
      platform: "zhihu",
      platform_en: "Zhihu Hot List",
      date: "2026-12-02",
      generated_at: "2026-12-02T09:10:00.000Z",
      model: "deepseek-chat",
      items: [
        { rank: 1, source_fetched_at: "2026-12-02T08:00:00Z", title: "如何评价", url: "https://example.com/c", title_en: "How to judge this", gloss: "A question inviting opinions." },
      ],
    },
  ],
};

before(() => {
  saveBriefs(day);
});

after(() => {
  rmSync(dir, { recursive: true, force: true });
});

test("a saved brief reads back with the same boards", () => {
  const loaded = loadBriefs("2026-12-02");
  assert.ok(loaded);
  assert.equal(loaded.boards.length, 2);
  assert.equal(loaded.boards[0].items[0].title_en, "Buffett has died");
  assert.equal(loaded.boards[0].items[1].heat, "1.2M");
});

test("a date with no brief reads back as null, not a throw", () => {
  assert.equal(loadBriefs("2020-01-01"), null);
});

test("brief dates list newest first", () => {
  saveBriefs({ ...day, date: "2026-12-03", boards: [] });
  const dates = listBriefDates();
  assert.equal(dates[0], "2026-12-03");
  assert.deepEqual(dates, [...dates].sort().reverse());
});

test("flattening keeps board attribution and item order", () => {
  const flat = flattenBrief(loadBriefs("2026-12-02")!);
  assert.equal(flat.length, 3);
  assert.deepEqual(flat.map((i) => i.rank), [1, 2, 1]);
  assert.equal(flat[0].gloss, "A headline claiming the investor has died.");
});

test("a malformed date is refused rather than written", () => {
  // Not a shape the filename pattern can absorb: a single-digit month would
  // sort and glob differently from every other file in the directory.
  assert.throws(() => saveBriefs({ ...day, date: "2026-12-2" }));
});

test("the index separates board observations", () => {
  const index = loadBriefIndex("2026-12-02");
  assert.equal(index.get("weibo")?.get(observationKey(day.boards[0].items[0])!)?.title_en, "Buffett has died");
  assert.equal(index.get("zhihu")?.get(observationKey(day.boards[1].items[0])!)?.title_en, "How to judge this");
  // A title the brief never saw must not borrow its neighbour's translation.
  assert.equal(index.get("weibo")?.get("一条简报没见过的标题"), undefined);
});

test("the newest index skips a day whose brief carries no boards", () => {
  // The later day written above has an empty crossed-out board list; returning
  // it would hand the caller an index that matches nothing.
  const newest = loadNewestBriefIndex();
  assert.ok(newest);
  assert.equal(newest.date, "2026-12-02");
  assert.ok(newest.index.size > 0);
});

test("observation identity requires a valid timestamp with a timezone", () => {
  for (const stamp of ["2025-02-30T09:00:00Z", "2025-01-01", "2025-01-01T09:00:00", "2999-01-01T00:00:00Z"]) {
    assert.equal(observationKey({ ...day.boards[0].items[0], source_fetched_at: stamp }), null, stamp);
  }
});

test("archive and brief writes refuse the same directory, including aliases", async t => {
  const { saveDay } = await import("../src/archive/store.js");
  const { symlinkSync, readFileSync } = await import("node:fs");
  const old = process.env.HOTLENS_ARCHIVE_DIR;
  t.after(() => {
    if (old === undefined) delete process.env.HOTLENS_ARCHIVE_DIR;
    else process.env.HOTLENS_ARCHIVE_DIR = old;
  });
  const alias = join(dir, "alias");
  symlinkSync(dir, alias, "junction");
  const saved = () => readFileSync(join(dir, day.date + ".json"), "utf8");
  const original = saved();
  for (const path of [dir, alias]) {
    process.env.HOTLENS_ARCHIVE_DIR = path;
    assert.throws(() => saveDay({ date: day.date, captured_at: day.generated_at, platforms: {} }), /separate directories/);
    assert.throws(() => saveBriefs({ ...day, boards: [] }), /separate directories/);
    assert.equal(saved(), original);
  }
});
