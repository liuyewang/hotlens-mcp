import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

interface SnapshotShape {
  category: string;
  generated_at: string;
  boards: { hashid: string; error?: unknown; items: unknown[] }[];
}

function cacheDirectory(): string {
  return process.env.HOTLENS_SNAPSHOT_CACHE_DIR || join(homedir(), ".hotlens", "mcp-cache", "snapshots");
}

function cachePath(category: string): string | null {
  if (!/^[a-z0-9-]{1,40}$/.test(category)) return null;
  return join(cacheDirectory(), `${category}.json`);
}

/** Shared by network reads and disk reads, including copies from older clients. */
export function hasSnapshotBoards(boards: unknown): boards is SnapshotShape["boards"] {
  return Array.isArray(boards) && boards.every(board =>
    typeof board?.hashid === "string" && board.hashid.trim() &&
    Array.isArray(board.items) && board.items.every((item: { title?: unknown; url?: unknown; rank?: unknown }) =>
      typeof item?.title === "string" && item.title.trim() &&
      typeof item.url === "string" && item.url.trim() && Number.isFinite(item.rank)));
}

function validSnapshot(value: unknown, category: string): value is SnapshotShape {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<SnapshotShape>;
  return candidate.category === category
    && typeof candidate.generated_at === "string"
    && Number.isFinite(Date.parse(candidate.generated_at))
    && hasSnapshotBoards(candidate.boards)
    // Empty live responses are meaningful, but cannot serve an offline ranking.
    && candidate.boards.some(board => !board.error && board.items.length > 0);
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
