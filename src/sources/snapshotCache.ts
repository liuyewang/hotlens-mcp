import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

interface SnapshotShape {
  category: string;
  generated_at: string;
  boards: unknown[];
}

function cacheDirectory(): string {
  return process.env.HOTLENS_SNAPSHOT_CACHE_DIR || join(homedir(), ".hotlens", "mcp-cache", "snapshots");
}

function cachePath(category: string): string | null {
  if (!/^[a-z0-9-]{1,40}$/.test(category)) return null;
  return join(cacheDirectory(), `${category}.json`);
}

function validSnapshot(value: unknown, category: string): value is SnapshotShape {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<SnapshotShape>;
  return candidate.category === category
    && typeof candidate.generated_at === "string"
    && Number.isFinite(Date.parse(candidate.generated_at))
    && Array.isArray(candidate.boards);
}

export function readSnapshotCache<T extends SnapshotShape>(category: string): T | null {
  const path = cachePath(category);
  if (!path) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return validSnapshot(parsed, category) ? parsed as T : null;
  } catch {
    return null;
  }
}

export function writeSnapshotCache(category: string, snapshot: unknown): void {
  const path = cachePath(category);
  if (!path || !validSnapshot(snapshot, category)) return;
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    mkdirSync(cacheDirectory(), { recursive: true });
    writeFileSync(temporary, JSON.stringify(snapshot), { encoding: "utf8", mode: 0o600 });
    renameSync(temporary, path);
  } catch {
    try { rmSync(temporary, { force: true }); } catch {}
    // A read-only disk disables fallback; it must not break a good network read.
  }
}
