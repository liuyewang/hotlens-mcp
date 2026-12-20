// Offline audit of saved R2 responses. Never use the shared current snapshot as a fallback.
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {browserTarget, pddGoodsId} from "../worker/src/browser-boards.ts";

const hour = 3600000;
type Read = (key: string) => any;

function inspect(time: number, target: NonNullable<ReturnType<typeof browserTarget>>, read: Read) {
  const id = "browser-" + new Date(time).toISOString().slice(0,13) + "-" + target.key;
  const failed = read(id+"failed");
  if (failed) return {id, issue:failed.unknown ? "unverified failure status" : "failure receipt"};
  const attempt = Date.parse(read(id+"attempt")?.scheduled);
  const done = read(id+"completed");
  const snapshot = read(id+".json");
  const board = snapshot?.boards?.[0];
  const stamp = Date.parse(done?.timestamp);
  if (!(attempt >= time && attempt < time+60000 && stamp >= attempt && stamp < time+hour)
      || done?.run_id !== id || done.hashid !== target.hashid || done.count !== 20
      || snapshot?.run_id !== id || snapshot.category !== "rebang" || snapshot.boards?.length !== 1
      || board?.hashid !== target.hashid || board.source_fetched_at !== done.timestamp
      || board.stale || board.degraded || !Array.isArray(board.items) || board.items.length !== 20)
    return {id, issue:"missing or inconsistent evidence"};
  const urls = new Set(), identities = new Set();
  for (const item of board.items) {
    const title = typeof item?.title === "string" && item.title.trim();
    let url: URL;
    try { url = new URL(item?.url); } catch { return {id, issue:"invalid URL"}; }
    const identity = target.key === "pdd" ? pddGoodsId(url) : title;
    if (!title || !identity || identities.has(identity) || urls.has(url.href) || item.rank !== urls.size+1
        || url.protocol !== "https:" || url.username || url.password || url.pathname === "/"
        || !(url.hostname === target.domain || url.hostname.endsWith("."+target.domain)))
      return {id, issue:"invalid entry"};
    urls.add(url.href);
    identities.add(identity);
  }
  return {id, stamp};
}

export function auditWindow(start: number, end: number, read: Read) {
  if (!(Number.isFinite(start) && end > start && end-start <= 24*hour)) throw Error("Expected up to 24 hours");
  const last: Record<string,number> = {};
  const maxGapHours: Record<string,number|null> = {};
  const counts: Record<string,number> = {};
  const issues = [];
  let successes = 0;
  for (let time = Math.ceil(start/hour)*hour-24*hour; time < end; time+=hour) {
    const target = browserTarget(time);
    if (!target) continue;
    const result = inspect(time,target,read);
    const key = target.key;
    if (time < start) {
      if (result.stamp !== undefined && result.stamp < start) last[key] = result.stamp;
      continue;
    }
    counts[key] ??= 0;
    if (result.stamp === undefined || result.stamp >= end) {
      issues.push({id:result.id, issue:result.issue ?? "late completion"});
      continue;
    }
    if (last[key] === undefined) maxGapHours[key] = null;
    else if (maxGapHours[key] !== null)
      maxGapHours[key] = Math.max(maxGapHours[key] ?? 0, (result.stamp-last[key])/hour);
    last[key] = result.stamp;
    successes++;
    counts[key]++;
  }
  for (const key of Object.keys(counts)) {
    if (last[key] === undefined) maxGapHours[key] = null;
    else if (maxGapHours[key] !== null)
      maxGapHours[key] = Math.max(maxGapHours[key] ?? 0, (end-last[key])/hour);
  }
  const pass = end-start === 24*hour && !issues.length && successes === 12 &&
    Object.keys(counts).length === 3 && Object.values(counts).every(n=>n===4) &&
    Object.values(maxGapHours).every(gap=>gap !== null && gap <= 9);
  return {pass, successes, counts, maxGapHours, issues};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [from,to,...dirs] = process.argv.slice(2);
  if (!dirs.length || ![from,to].every(s=>/(Z|[+-]\d\d:\d\d)$/.test(s)))
    throw Error("Supply start and end with time zones, then evidence directories");
  const absent = new Set(dirs.flatMap(dir=>readFileSync(join(dir,"errors"),"utf8").split("\n")));
  const report = auditWindow(Date.parse(from), Date.parse(to), key=>{
    for (const dir of dirs) {
      try { return JSON.parse(readFileSync(join(dir,key),"utf8")); }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
    }
    if (key.endsWith("failed") && !absent.has(key+" 404")) return {unknown:true};
  });
  console.log(JSON.stringify(report,null,2));
  if (!report.pass) process.exitCode = 1;
}
