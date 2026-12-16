import { isDeepStrictEqual } from "node:util";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { archiveDir, prepareStore } from "../storage.js";
import { join } from "node:path";
import type { HotItem } from "../types.js";

/**
 * One day of captured boards, stored on disk so that "what China was talking
 * about on a given date" survives even when every live source has moved on.
 *
 * Only the present can be captured: live sources have no back catalogue, and
 * the aggregator's historical endpoint costs 15 credits per board per day. So
 * the archive only ever grows forward from the day it starts running.
 */
export interface ArchiveDay {
  /** Local calendar date, YYYY-MM-DD. */
  date: string;
  /** When the snapshot was actually taken (ISO). */
  captured_at: string;
  /** Keyed by platform id or board domain. */
  platforms: Record<string, HotItem[]>;
  /** Platforms that were requested but returned nothing. */
  failed?: string[];
  /** Which tool or command produced this snapshot. */
  produced_by?: string;
  /** Original scheduled boards, recorded when a later lookup adds another platform. */
  scheduled_platforms?: string[];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export { archiveDir };

/** Local calendar date, not UTC — "today" should mean the user's today. */
export function todayLocal(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isValidDate(date: string): boolean {
  return DATE_RE.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00`));
}

function pathFor(date: string): string {
  return join(archiveDir(), `${date}.json`);
}

export function saveDay(day: ArchiveDay): string {
  const dir = archiveDir();
  prepareStore(dir);
  const path = pathFor(day.date);
  writeFileSync(path, JSON.stringify(day));
  return path;
}

export function loadDay(date: string): ArchiveDay | null {
  if (!isValidDate(date)) return null;
  try {
    const raw = readFileSync(pathFor(date), "utf8");
    const parsed = JSON.parse(raw) as ArchiveDay;
    if (!parsed || typeof parsed !== "object" || !parsed.platforms) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Every archived date, newest first. */
export function listDays(): string[] {
  try {
    return readdirSync(archiveDir())
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -5))
      .filter(isValidDate)
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

/**
 * The most recent snapshot strictly before `date`, used to fall back when a
 * live fetch fails. Returns null when the archive is empty.
 */
export function findLatestBefore(date: string): ArchiveDay | null {
  const older = listDays().filter((d) => d < date);
  for (const d of older) {
    const day = loadDay(d);
    if (day) return day;
  }
  return null;
}

export function archiveStats(): {
  days: number;
  oldest: string | null;
  newest: string | null;
  dir: string;
} {
  const days = listDays();
  return {
    days: days.length,
    oldest: days.length ? days[days.length - 1] : null,
    newest: days.length ? days[0] : null,
    dir: archiveDir(),
  };
}

// Replace only the boards in this lookup. Two boards can share a domain,
// and a narrow cache hit can be an exact prefix of a wider earlier read.
function updateRows(previous: HotItem[], incoming: HotItem[]): HotItem[] {
  if (!previous.length) return incoming;
  const replaced = new Set(incoming.map(row => row.board_hashid));
  for (const id of replaced) {
    const before = previous.filter(row => row.board_hashid === id);
    const next = incoming.filter(row => row.board_hashid === id);
    if (before.length > next.length &&
        isDeepStrictEqual(before.slice(0, next.length), JSON.parse(JSON.stringify(next)))) {
      replaced.delete(id);
    }
  }
  if (!replaced.size) return previous;
  return [
    ...incoming.filter(row => replaced.has(row.board_hashid)),
    ...previous.filter(row => !replaced.has(row.board_hashid)),
  ];
}

/**
 * Merge one platform's fresh items into that day's snapshot instead of
 * replacing the file. Calling list_hot_topics five times for five platforms
 * should build up a five-platform day, not leave the last one standing.
 */
export function mergeIntoDay(
  date: string,
  incoming: Record<string, HotItem[]>,
  options: { producedBy?: string; failed?: string[] } = {},
): string {
  const existing = loadDay(date);
  const merged: Record<string, HotItem[]> = { ...(existing?.platforms ?? {}) };
  const updates: [string, HotItem[]][] = [];
  for (const [key, items] of Object.entries(incoming)) {
    if (!items.length) continue;
    const rows = updateRows(merged[key] ?? [], items);
    if (rows !== merged[key]) updates.push([key, rows]);
  }
  if (existing && !updates.length && !options.failed?.length) return pathFor(date);
  // The CLI snapshot is evidence for the published edition. A later MCP
  // lookup may be limited to three rows or belong to a different time slot.
  if (existing?.produced_by === "archive-cli") {
    const scheduled = existing.scheduled_platforms ?? Object.keys(merged).filter(key => merged[key].length);
    const additions = updates.filter(([key]) => !scheduled.includes(key));
    if (!additions.length) return pathFor(date);
    return saveDay({
      ...existing,
      scheduled_platforms: scheduled,
      platforms: { ...merged, ...Object.fromEntries(additions) },
    });
  }
  for (const [key, items] of updates) merged[key] = items;
  return saveDay({
    date,
    captured_at: new Date().toISOString(),
    platforms: merged,
    ...(options.failed?.length ? { failed: options.failed } : {}),
    produced_by: options.producedBy ?? existing?.produced_by ?? "mcp",
  });
}
