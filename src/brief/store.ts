import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { BoardBrief } from "./enrich.js";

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

export function briefDir(): string {
  return process.env.HOTLENS_BRIEF_DIR || join(homedir(), ".hotlens", "briefs");
}

function pathFor(date: string): string {
  return join(briefDir(), `${date}.json`);
}

export function saveBriefs(day: BriefDay): string {
  // The date becomes a filename, so a malformed one would either land outside
  // the directory or produce a file nothing can ever read back.
  if (!DATE_RE.test(day.date)) {
    throw new Error(`Refusing to write a brief for "${day.date}": not a YYYY-MM-DD date.`);
  }
  mkdirSync(briefDir(), { recursive: true });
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
      title_en: item.title_en,
      gloss: item.gloss,
      url: item.url,
      ...(item.heat ? { heat: item.heat } : {}),
    })),
  );
}
