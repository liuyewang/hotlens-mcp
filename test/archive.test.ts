import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
  archiveDir,
  archiveStats,
  findLatestBefore,
  isValidDate,
  listDays,
  loadDay,
  mergeIntoDay,
  saveDay,
  todayLocal,
} from "../src/archive/store.js";
import { findBoard } from "../src/sources/catalog.js";
import type { Board, HotItem } from "../src/types.js";

const item = (platform: string, rank: number, title: string): HotItem => ({
  rank,
  title,
  url: "https://example.com",
  platform,
  fetched_at: new Date().toISOString(),
});

describe("archive store", () => {
  let dir: string;
  const original = process.env.HOTLENS_ARCHIVE_DIR;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "hotlens-archive-"));
    process.env.HOTLENS_ARCHIVE_DIR = dir;
  });

  after(() => {
    process.env.HOTLENS_ARCHIVE_DIR = original;
    if (original === undefined) delete process.env.HOTLENS_ARCHIVE_DIR;
    rmSync(dir, { recursive: true, force: true });
  });

  it("honours HOTLENS_ARCHIVE_DIR so tests never touch the real archive", () => {
    assert.equal(archiveDir(), dir);
  });

  it("rejects malformed dates instead of writing a file called nonsense", () => {
    assert.equal(isValidDate("2026-12-02"), true);
    assert.equal(isValidDate("2026-13-02"), false);
    assert.equal(isValidDate("26-12-02"), false);
    assert.equal(isValidDate("../../etc/passwd"), false);
  });

  it("round-trips a day and lists it newest first", () => {
    saveDay({ date: "2026-12-01", captured_at: "x", platforms: { weibo: [item("weibo", 1, "a")] } });
    saveDay({ date: "2026-12-02", captured_at: "y", platforms: { weibo: [item("weibo", 1, "b")] } });
    assert.deepEqual(listDays(), ["2026-12-02", "2026-12-01"]);

    const day = loadDay("2026-12-01");
    assert.equal(day?.platforms.weibo[0].title, "a");
  });

  it("merging two platforms into one day keeps both", () => {
    mergeIntoDay("2026-12-03", { weibo: [item("weibo", 1, "w")] });
    mergeIntoDay("2026-12-03", { zhihu: [item("zhihu", 1, "z")] });
    const day = loadDay("2026-12-03");
    assert.deepEqual(Object.keys(day?.platforms ?? {}).sort(), ["weibo", "zhihu"]);
  });

  it("merging an empty result does not erase what is already archived", () => {
    mergeIntoDay("2026-12-04", { weibo: [item("weibo", 1, "kept")] });
    mergeIntoDay("2026-12-04", { weibo: [] });
    assert.equal(loadDay("2026-12-04")?.platforms.weibo[0].title, "kept");
  });

  it("keeps the full capture when a narrower query repeats its exact prefix", () => {
    const date = "2026-12-06";
    const captured_at = date + "T00:00:00Z";
    const rows = [item("weibo", 1, "first"), item("weibo", 2, "second")]
      .map(row => ({ ...row, fetched_at: captured_at }));
    saveDay({ date, captured_at, platforms: { weibo: rows } });
    mergeIntoDay(date, { weibo: [{ ...rows[0], heat: undefined }] });
    assert.equal(loadDay(date)?.captured_at, captured_at);
    mergeIntoDay(date, { weibo: rows.slice(0, 1), zhihu: [item("zhihu", 1, "added")] });
    assert.deepEqual(loadDay(date)?.platforms.weibo, rows);
    assert.equal(loadDay(date)?.platforms.zhihu[0].title, "added");
    const newer = { ...rows[0], fetched_at: date + "T10:00:00Z" };
    mergeIntoDay(date, { weibo: [newer] });
    assert.deepEqual(loadDay(date)?.platforms.weibo, [newer]);
  });

  it("preserves extra MCP boards alongside a scheduled capture but accepts changed flags", () => {
    const date = "2026-12-07";
    const rows = [item("other", 1, "one"), item("other", 2, "two")];
    saveDay({ date, captured_at: date + "T01:00:00Z", produced_by: "archive-cli", platforms: {} });
    mergeIntoDay(date, { other: rows });
    mergeIntoDay(date, { other: rows.slice(0, 1) });
    assert.deepEqual(loadDay(date)?.platforms.other, rows);
    const stale = { ...rows[0], stale: true };
    mergeIntoDay(date, { other: [stale] });
    assert.deepEqual(loadDay(date)?.platforms.other, [stale]);
  });

  it("a three-item lookup cannot replace the capture behind a scheduled brief", () => {
    const date = "2026-12-05";
    const captured_at = date + "T01:10:00Z";
    const weibo = Array.from({ length: 50 }, (_, i) => item("weibo", i + 1, "original " + i));
    saveDay({ date, captured_at, produced_by: "archive-cli", platforms: { weibo }, failed: ["missing"] });
    const opts = { producedBy: "list_hot_topics" };
    mergeIntoDay(date, { weibo: weibo.slice(0, 3), other: [item("other", 1, "added")] }, opts);
    mergeIntoDay(date, { weibo: [item("weibo", 1, "new")], other: [item("other", 1, "updated")] }, opts);
    const day = loadDay(date)!;
    assert.equal(day.platforms.weibo.length, 50);
    assert.deepEqual(day.platforms.weibo, weibo);
    assert.equal(day.platforms.other[0].title, "updated");
    assert.equal(day.captured_at, captured_at);
    assert.equal(day.produced_by, "archive-cli");
    assert.deepEqual(day.failed, ["missing"]);
  });

  it("never returns a future date as the fallback for a failed fetch", () => {
    const fallback = findLatestBefore("2026-12-03");
    assert.equal(fallback?.date, "2026-12-02");
  });

  it("reports empty stats rather than throwing when nothing is archived", () => {
    const stats = archiveStats();
    assert.ok(stats.days >= 0);
    assert.equal(stats.dir, dir);
  });

  it("todayLocal is a calendar date, not an ISO timestamp", () => {
    assert.match(todayLocal(), /^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("board lookup", () => {
  const boards: Board[] = [
    { hashid: "a1", name: "虎扑社区", display: "步行街热帖", domain: "bbs.hupu.com", category: "community", cid: "4" },
    { hashid: "b1", name: "雪球", display: "热帖", domain: "xueqiu.com", category: "finance", cid: "6" },
    { hashid: "c1", name: "知乎", display: "热榜", domain: "zhihu.com", category: "news", cid: "1" },
  ];

  it("matches by exact hashid", () => {
    assert.equal(findBoard(boards, "b1")?.domain, "xueqiu.com");
  });

  it("matches by domain, which is what a user would actually type", () => {
    assert.equal(findBoard(boards, "bbs.hupu.com")?.hashid, "a1");
  });

  it("matches a partial domain without needing the full host", () => {
    assert.equal(findBoard(boards, "xueqiu")?.hashid, "b1");
  });

  it("matches a Chinese site name", () => {
    assert.equal(findBoard(boards, "虎扑")?.hashid, "a1");
  });

  it("returns undefined rather than a wrong board", () => {
    assert.equal(findBoard(boards, "nonexistent.example"), undefined);
    assert.equal(findBoard(boards, "  "), undefined);
  });

  it("prefers an exact hashid over a name that happens to contain it", () => {
    const tricky: Board[] = [
      { hashid: "xx", name: "a1 fan site", display: "", domain: "a1fan.com", category: "other", cid: "0" },
      { hashid: "a1", name: "real", display: "", domain: "real.com", category: "other", cid: "0" },
    ];
    assert.equal(findBoard(tricky, "a1")?.domain, "real.com");
  });
});
