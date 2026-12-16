import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { briefDir, prepareStore } from "../storage.js";
import { join } from "node:path";
import { validCaptureTime } from "../sources/tophub.js";
import type { BoardBrief, BriefItem } from "./enrich.js";

/**
 * The English brief for one day, kept beside the raw archive rather than inside
 * it: the raw snapshot is a record of what the platforms said, this is a
 * derived reading of that record. Mixing the two would make it impossible to
 * regenerate the English without rewriting the evidence.
 */
export interface BriefDay {
  date: string;
  generated_at: string;
  model: string;
  boards: BoardBrief[];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export { briefDir };

function pathFor(date: string): string {
  return join(briefDir(), `${date}.json`);
}

export function saveBriefs(day: BriefDay): string {
  // The date becomes a filename, so a malformed one would either land outside
  // the directory or produce a file nothing can ever read back.
  if (!DATE_RE.test(day.date)) {
    throw new Error(`Refusing to write a brief for "${day.date}": not a YYYY-MM-DD date.`);
  }
  prepareStore(briefDir());
  const path = pathFor(day.date);
  writeFileSync(path, JSON.stringify(day));
  return path;
}

export function loadBriefs(date: string): BriefDay | null {
  if (!DATE_RE.test(date)) return null;
  try {
    const parsed = JSON.parse(readFileSync(pathFor(date), "utf8")) as BriefDay;
    if (!parsed || !Array.isArray(parsed.boards)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function listBriefDates(): string[] {
  try {
    return readdirSync(briefDir())
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -5))
      .filter((date) => DATE_RE.test(date))
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

/** Flatten a day's briefs into one English list for `get_history`. */
export function flattenBrief(day: BriefDay): Array<Record<string, unknown>> {
  return day.boards.flatMap((board) =>
    board.items.map((item) => ({
      platform: board.platform,
      platform_en: board.platform_en,
      rank: item.rank,
      title: item.title,
      source_fetched_at: item.source_fetched_at ?? null,
      title_en: item.title_en,
      gloss: item.gloss,
      ...(item.correction ? { correction: item.correction } : {}),
      url: item.url,
      ...(item.heat ? { heat: item.heat } : {}),
    })),
  );
}

type Observation = Pick<BriefItem, "title" | "url" | "rank" | "source_fetched_at">;
type BriefIndex = Map<string, Map<string, BriefItem>>;

// Search links and titles can recur across captures. Unknown times cannot establish identity.
export function observationKey(item: Observation): string | null {
  if (!item.title || !item.url || !Number.isSafeInteger(item.rank) || item.rank < 1 ||
      !validCaptureTime(item.source_fetched_at)) return null;
  return JSON.stringify([item.title, item.url, item.rank, item.source_fetched_at]);
}

export function loadBriefIndex(date: string): BriefIndex {
  const index: BriefIndex = new Map();
  const day = loadBriefs(date);
  if (!day || day.date !== date) return index;
  const generated = validCaptureTime(day.generated_at);
  if (!generated) return index;
  const seen = new Set<string>();
  for (const board of day.boards) {
    const entries = index.get(board.platform) ?? new Map<string, BriefItem>();
    for (const item of board.items) {
      const key = observationKey(item);
      if (!key || Date.parse(item.source_fetched_at!) > Date.parse(generated)) continue;
      // A later duplicate must never reinstate a disputed reading, even across board blocks.
      const id = JSON.stringify([board.platform, key]);
      if (seen.has(id)) entries.delete(key);
      else {
        seen.add(id);
        entries.set(key, item);
      }
    }
    index.set(board.platform, entries);
  }
  return index;
}

/** The newest brief on disk at or before `date`, since a day may have none. */
export function loadNewestBriefIndex(maxAgeDays = 7): { date: string; index: BriefIndex } | null {
  for (const date of listBriefDates().slice(0, maxAgeDays)) {
    const index = loadBriefIndex(date);
    if (index.size > 0) return { date, index };
  }
  return null;
}
