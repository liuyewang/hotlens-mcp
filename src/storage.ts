import { mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function archiveDir(): string {
  return process.env.HOTLENS_ARCHIVE_DIR || join(homedir(), ".hotlens", "archive");
}

export function briefDir(): string {
  return process.env.HOTLENS_BRIEF_DIR || join(homedir(), ".hotlens", "briefs");
}

// Both stores use YYYY-MM-DD.json. Check the actual directories after creation
// so relative paths, symlinks and case-insensitive aliases cannot hide a collision.
export function prepareStore(dir: string): void {
  mkdirSync(dir, { recursive: true });
  const archive = statSync(archiveDir(), { throwIfNoEntry: false, bigint: true });
  const brief = statSync(briefDir(), { throwIfNoEntry: false, bigint: true });
  if (archive && brief && archive.dev === brief.dev && archive.ino === brief.ino) {
    throw new Error("Use separate directories for HOTLENS_ARCHIVE_DIR and HOTLENS_BRIEF_DIR.");
  }
}
