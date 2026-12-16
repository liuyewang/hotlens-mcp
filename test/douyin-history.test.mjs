import test from "node:test";
import assert from "node:assert/strict";
import { history } from "../examples/douyin-history.mjs";

const first = "2026-12-06";
const id = "7714363336838638763";
const row = { rank: 1, url: "https://www.douyin.com/video/" + id, title: "原题", title_en: "Headline" };
const edition = (date, items) => Response.json({
  date, generated_at: date + "T01:10:00Z", boards: items ? [{ platform: "douyin", items }] : [],
});

test("keeps each rank, long ID, raw metric, unknown time and missing edition distinct", async () => {
  const responses = [
    edition(first, [{ ...row, source_fetched_at: "2026-12-05T14:00:21Z", heat: "60万" }]),
    new Response(null, { status: 404 }),
    edition("2026-12-08"),
    edition("2026-12-09", [{ ...row, rank: 11 }]),
  ];
  const calls = [];
  const result = await history(first, "2026-12-09", async url => {
    calls.push(url);
    return responses.shift();
  });
  assert.equal(calls.length, 4);
  assert.equal(calls[1], "https://api.hotlens.ai/brief/2026-12-07");
  assert.equal(result.editionsWithDouyin, 2);
  assert.deepEqual(result.gaps.map(g => g.reason), ["edition unavailable", "Douyin unavailable"]);
  assert.equal(result.videosWithDifferentRanks, 1);
  assert.equal(result.distinctVideos, 1);
  assert.equal(result.observations, 2);
  assert.equal(result.videos[0].id, id);
  assert.deepEqual(result.videos[0].appearances.map(a => [a.rank, a.captured, a.heat]),
    [[1, "2026-12-05T14:00:21Z", "60万"], [11, null, null]]);
});

test("an unavailable window gives no numeric estimate", async () => {
  const result = await history(first, first, async () => new Response(null, { status: 404 }));
  assert.equal(result.editionsWithDouyin, 0);
  assert.equal(result.distinctVideos, null);
  assert.equal(result.videosWithDifferentRanks, null);
  assert.equal(result.observations, null);
});

test("invalid ranges, errors and inconsistent rows cannot produce a partial count", async () => {
  for (const end of ["2026-12-05", "2026-12-20", "2026-12-32", undefined]) {
    await assert.rejects(history(first, end, assert.fail), /start and end/);
  }
  await assert.rejects(history(first, first, async () => new Response(null, { status: 503 })), /503/);
  await assert.rejects(history(first, first, async () => edition("2026-12-07", [row])), /invalid edition/);
  for (const items of [[row, row], [{ ...row, rank: 0 }], [{ ...row, url: "https://example.org" }],
    [{ ...row, source_fetched_at: "2026-12-07T14:00:00Z" }]]) {
    await assert.rejects(history(first, first, async () => edition(first, items)), /invalid observation/);
  }
});

test("CSV preserves the full video URL, unknown capture and edition provenance without free text", async () => {
  const data = await history(first, first, async () => edition(first, [{ ...row, title: "=1+1" }]));
  const { rankCsv } = await import("../examples/douyin-history.mjs");
  assert.equal(rankCsv(data), [
    "edition,rank,video_url,captured_utc,generated_utc,edition_url",
    [first, 1, row.url, "", first + "T01:10:00.000Z", "https://api.hotlens.ai/brief/" + first].join(","),
    "",
  ].join("\n"));
  for (const source_fetched_at of ["2026-02-30T00:00:00Z", "2026-12-02T12:00:00", "2026-12-02Z"]) {
    await assert.rejects(history(first, first, async () => edition(first, [{ ...row, source_fetched_at }])), /invalid observation/);
  }
});

test("compare only exact play labels on consecutive editions with advancing captures", async () => {
  const labels = ["10次播放","9次播放","9次播放","20次播放","60万","2次播放",null,
    "100次播放","3次播放","4次播放","5次播放","6次播放"];
  const result = await history(first, "2026-12-17", async url => {
    const date = url.slice(-10);
    const i = Number(date.slice(-2)) - 6;
    if (labels[i] === null) return new Response(null, {status:404});
    const captured = i === 8 ? undefined : (i === 10 ? "2026-12-15" : date) + "T00:00:00Z";
    return edition(date, [{ ...row, heat: labels[i], source_fetched_at: captured }]);
  });
  // 9 adjacent pairs. Skip two around an unlabelled unit, two around a missing
  // capture and one repeated capture. Dec 11 to Dec 13 is not an adjacent pair.
  assert.deepEqual(result.nextDayPlayLabels, {lower:1, higher:2, equal:1, unknown:5});
  const empty = await history(first, first, async () => new Response(null, {status:404}));
  assert.equal(empty.nextDayPlayLabels, null);
});

test("a correction and its citation belong to one appearance, not every appearance of a video", async () => {
  const correction = { date: "2026-12-16", note: "The cost was for modifications." };
  const story_url = "https://hotlens.ai/?brief=" + first + "&board=douyin&story=abc#story";
  const story_json_url = "https://api.hotlens.ai/brief/" + first + "/douyin/abc";
  const cited = { ...row, story_url, story_json_url };
  const responses = [
    edition(first, [{ ...cited, correction: { ...correction, internal: true } }]),
    edition("2026-12-07", [cited]),
  ];
  const report = await history(first, "2026-12-07", async () => responses.shift());
  const [a, b] = report.videos[0].appearances;
  assert.deepEqual(a.correction, correction);
  assert.equal(a.story_url, story_url);
  assert.equal(a.story_json_url, story_json_url);
  assert.equal(b.correction, undefined);
  assert.equal(b.story_url, undefined);
  assert.equal(b.story_json_url, undefined);
  assert.equal(b.source, "https://api.hotlens.ai/brief/2026-12-07");
});

test("never silently export a corrected headline with an unusable note", async () => {
  for (const correction of [
    { date: "2026-12-05", note: "Too early" }, { date: "2026-12-32", note: "Invalid" },
    { date: first, note: " " }, { date: first, note: 3 },
  ]) {
    await assert.rejects(history(first, first, async () => edition(first, [{ ...row, correction }])), /invalid correction/);
  }
});

test("SUGAR JSONL groups ranks by video and uses the latest capture, not the latest edition", async () => {
  const { sugarJsonl } = await import("../examples/douyin-history.mjs");
  const correction = { date: "2026-12-16", note: "The caption gave no price." };
  const recent = first + "T00:00:00Z";
  const responses = [
    edition(first, [{ ...row, correction, source_fetched_at: recent }]),
    edition("2026-12-07", [{ ...row, rank: 7, source_fetched_at: "2026-12-05T00:00:00Z" }]),
  ];
  const report = await history(first, "2026-12-07", async () => responses.shift());
  const record = JSON.parse(sugarJsonl(report));
  assert.equal(record.native_id, id);
  assert.equal(record.canonical_url, row.url);
  assert.equal(record.collected_at, recent);
  assert.equal(record.source_url, "https://api.hotlens.ai/brief/" + first);
  assert.equal(record.original_text, row.title);
  assert.equal(record.published_at, undefined);
  const observations = record.raw_stats.observations;
  assert.deepEqual(observations.map(a => a.board_rank), [7, 1]);
  assert.equal(observations[0].correction, undefined);
  assert.deepEqual(observations[1].correction, correction);
  assert.equal(observations[1].ai_headline_en, row.title_en);
  assert.equal(observations[1].heat_label, null);
  assert.equal(report.videos[0].appearances[0].edition, first);
});

test("SUGAR export rejects absent data, missing capture times and missing originals", async () => {
  const { sugarJsonl } = await import("../examples/douyin-history.mjs");
  for (const items of [undefined, [row], [{ ...row, title: " ", source_fetched_at: first + "T00:00:00Z" }]]) {
    const report = await history(first, first, async () => edition(first, items));
    assert.throws(() => sugarJsonl(report), /No Douyin|capture time|original title/);
  }
});

test("offline SUGAR merge keeps repeated videos, deduplicates equal editions and rejects revisions", async () => {
  const { mergeSugar, sugarJsonl } = await import("../examples/douyin-history.mjs");
  const day = (date, rank, changes) => edition(date, [{ ...row, rank, source_fetched_at: date + "T00:00:00Z", ...changes }]);
  const second = "2026-12-07";
  const one = async (date, rank, changes) => sugarJsonl(await history(date, date, async () => day(date, rank, changes)));
  const a = await one(first, 2);
  const b = await one(second, 7);
  const both = [day(first, 2), day(second, 7)];
  const expected = sugarJsonl(await history(first, second, async () => both.shift()));
  assert.equal(mergeSugar([a, b]), expected);
  assert.equal(mergeSugar([b, a, a]), expected);
  const revised = await one(first, 2, { correction: { date: second, note: "Revised" } });
  const swapped = await one(first, 2, { url: row.url + "0" });
  for (const other of [revised, swapped]) {
    assert.throws(() => mergeSugar([a, other]), /conflict.*2026-12-06/);
  }
  assert.throws(() => mergeSugar([a, ""]), /empty/i);
  assert.throws(() => mergeSugar([a, b.replace(id, "123")]), /invalid/i);
  assert.throws(() => mergeSugar([a, b.replace('"board_rank":7','"board_rank":0')]), /invalid/i);
});
