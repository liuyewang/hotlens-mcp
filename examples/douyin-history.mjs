// Node 18+. One GET per edition. Keep video IDs as strings (too long for Number).
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const validDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date)
  && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
const time = value => typeof value === "string" && validDate(value.slice(0, 10))
  && /^.{10}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
  ? Date.parse(value) : NaN;

// Compare the board labels only. Their counting window is unknown.
function comparePlayLabels(videos) {
  const counts = { lower: 0, higher: 0, equal: 0, unknown: 0 };
  const plays = label => typeof label === "string" && /^\d+次播放$/.test(label)
    ? BigInt(label.slice(0, -3)) : null;
  for (const { appearances } of videos) {
    for (let i = 1; i < appearances.length; i++) {
      const prev = appearances[i - 1], next = appearances[i];
      if (Date.parse(next.edition) - Date.parse(prev.edition) !== 86400000) continue;
      const before = plays(prev.heat), after = plays(next.heat);
      if (before === null || after === null || !(time(next.captured) > time(prev.captured))) {
        counts.unknown++;
      } else if (after < before) counts.lower++;
      else if (after > before) counts.higher++;
      else counts.equal++;
    }
  }
  return Object.values(counts).some(Boolean) ? counts : null;
}

function citation(item, date, source) {
  const result = {};
  if (item.correction != null) {
    const { date: revised, note } = item.correction;
    if (typeof revised !== "string" || !validDate(revised) || revised < date ||
        typeof note !== "string" || !note.trim()) throw Error(date + ": invalid correction");
    result.correction = { date: revised, note: note.trim() };
  }
  // Keep the edition source as fallback for older or inconsistent link pairs.
  const key = typeof item.story_json_url === "string" && item.story_json_url.split("/").pop();
  if (key && /^[a-z0-9]{1,13}$/.test(key) &&
      item.story_json_url === source + "/douyin/" + key &&
      item.story_url === `https://hotlens.ai/?brief=${date}&board=douyin&story=${key}#story`) {
    result.story_url = item.story_url;
    result.story_json_url = item.story_json_url;
  }
  return result;
}

export async function history(first, last, get = fetch) {
  const days = 1 + (Date.parse(last) - Date.parse(first)) / 86400000;
  if (!validDate(first) || !validDate(last) || days < 1 || days > 14) {
    throw Error("Provide YYYY-MM-DD start and end dates covering 1 to 14 days.");
  }
  const byId = new Map();
  const gaps = [];
  let observations = 0;
  for (let i = 0; i < days; i++) {
    const date = new Date(Date.parse(first) + i * 86400000).toISOString().slice(0, 10);
    const source = "https://api.hotlens.ai/brief/" + date;
    const response = await get(source, { redirect: "error", signal: AbortSignal.timeout(12000) });
    if (response.status === 404) {
      gaps.push({ date, reason: "edition unavailable" });
      continue;
    }
    if (!response.ok) throw Error(date + ": HTTP " + response.status);
    const brief = await response.json();
    if (brief.date !== date || !Number.isFinite(time(brief.generated_at)) || !Array.isArray(brief.boards)) {
      throw Error(date + ": invalid edition");
    }
    const boards = brief.boards.filter(b => b.platform === "douyin");
    if (!boards.length) {
      gaps.push({ date, reason: "Douyin unavailable" });
      continue;
    }
    const items = boards[0].items;
    if (boards.length !== 1 || !Array.isArray(items) || !items.length) throw Error(date + ": invalid board");
    const seen = new Set();
    for (const item of items) {
      const id = /^https:\/\/www\.douyin\.com\/video\/(\d+)$/.exec(item.url)?.[1];
      const captured = item.source_fetched_at ?? null;
      if (!id || seen.has(id) || !Number.isSafeInteger(item.rank) || item.rank < 1 ||
          (captured !== null && !(time(captured) <= time(brief.generated_at)))) {
        throw Error(date + ": invalid observation or duplicate video");
      }
      seen.add(id);
      if (!byId.has(id)) byId.set(id, { id, url: item.url, appearances: [] });
      byId.get(id).appearances.push({
        edition: date, source, generated: brief.generated_at, captured, rank: item.rank, heat: item.heat ?? null,
        title: item.title, title_en: item.title_en, ...citation(item, date, source),
      });
      observations++;
    }
  }
  const videos = [...byId.values()];
  const changed = videos.filter(v => new Set(v.appearances.map(a => a.rank)).size > 1);
  return { first, last, editionsWithDouyin: days - gaps.length, gaps,
    observations: observations || null, distinctVideos: videos.length || null,
    videosWithDifferentRanks: observations ? changed.length : null, nextDayPlayLabels: comparePlayLabels(videos), videos };
}

// Only validated fields from history(). Omit free text and keep long IDs inside URLs.
export function rankCsv(report) {
  if (!report.observations) throw Error("No Douyin observations available.");
  const rows = report.videos.flatMap(video => video.appearances.map(a => [
    a.edition, a.rank, video.url, a.captured ? new Date(a.captured).toISOString() : "",
    new Date(a.generated).toISOString(), a.source,
  ]));
  rows.sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]);
  return "edition,rank,video_url,captured_utc,generated_utc,edition_url\n"
    + rows.map(row => row.join(",")).join("\n") + "\n";
}

// SUGAR merges records by platform and native ID. Keep repeat observations
// together so an import cannot discard the earlier ranks within this window.
export function sugarJsonl(report) {
  if (!report.observations) throw Error("No Douyin observations available.");
  return report.videos.map(video => {
    const observations = video.appearances.map(a => {
      if (!a.captured) throw Error(a.edition + ": missing capture time");
      if (typeof a.title !== "string" || !a.title.trim()) throw Error(a.edition + ": missing original title");
      return {
        edition: a.edition, board_rank: a.rank, heat_label: a.heat,
        collected_at: a.captured, generated_at: a.generated, source_url: a.source,
        original_text: a.title, ai_headline_en: a.title_en, correction: a.correction,
        story_url: a.story_url, story_json_url: a.story_json_url,
      };
    });
    return JSON.stringify(sugarRecord(video.id, observations));
  }).join("\n") + "\n";
}

function sugarRecord(id, observations) {
  observations.sort((a, b) => time(a.collected_at) - time(b.collected_at) || a.edition.localeCompare(b.edition));
  const latest = observations.at(-1);
  return {
    platform: "douyin", native_id: id, canonical_url: "https://www.douyin.com/video/" + id,
    source_host: "api.hotlens.ai", source_url: latest.source_url,
    content_type: "ranking_entry", collected_at: latest.collected_at,
    original_text: latest.original_text, raw_stats: { observations },
  };
}

// Accept the original --sugar files only. Compare entire editions before
// regrouping: merging by video alone could retain a removed or replaced row.
export function mergeSugar(files) {
  if (files.length < 2) throw Error("Provide at least two HotLens --sugar files");
  const editions = new Map();
  for (const file of files) {
    if (!file.trim()) throw Error("Empty SUGAR file");
    const batch = new Map();
    for (const line of file.trim().split(/\r?\n/)) {
      const record = JSON.parse(line);
      const id = record.native_id, rows = record.raw_stats?.observations;
      if (typeof id !== "string" || !/^\d+$/.test(id) || !Array.isArray(rows) || !rows.length)
        throw Error("Invalid HotLens SUGAR record");
      for (const o of rows) {
        const date = o.edition;
        if (typeof date !== "string" || !validDate(date) || o.source_url !== "https://api.hotlens.ai/brief/" + date ||
            !(time(o.collected_at) <= time(o.generated_at)) || !Number.isSafeInteger(o.board_rank) ||
            o.board_rank < 1 || typeof o.original_text !== "string" || !o.original_text.trim())
          throw Error("Invalid observation for " + id);
        if (!batch.has(date)) batch.set(date, new Map());
        if (batch.get(date).has(id)) throw Error("Duplicate video " + id + " in " + date);
        batch.get(date).set(id, o);
      }
      if (!isDeepStrictEqual(record, sugarRecord(id, [...rows]))) throw Error("Invalid record for " + id);
    }
    for (const [date, rows] of batch) {
      if (editions.has(date) && !isDeepStrictEqual(editions.get(date), rows))
        throw Error("Edition conflict for " + date + ". Re-export the overlapping dates.");
      editions.set(date, rows);
    }
  }
  const videos = new Map();
  for (const date of [...editions.keys()].sort()) {
    for (const [id, observation] of editions.get(date)) {
      if (!videos.has(id)) videos.set(id, []);
      videos.get(id).push(observation);
    }
  }
  return [...videos].map(([id, rows]) => JSON.stringify(sugarRecord(id, rows))).join("\n") + "\n";
}

async function main(args) {
  if (args[0] === "--merge-sugar") {
    process.stdout.write(mergeSugar(args.slice(1).map(path => readFileSync(path, "utf8"))));
    return;
  }
  const [first, last, format] = args;
  if (format && !["--csv", "--sugar"].includes(format)) throw Error("Expected --csv or --sugar");
  const report = await history(first, last);
  if (format) {
    for (const gap of report.gaps) console.error(gap.date + ": " + gap.reason);
    process.stdout.write(format === "--csv" ? rankCsv(report) : sugarJsonl(report));
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
