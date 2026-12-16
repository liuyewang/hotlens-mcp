import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Board } from "../types.js";
import { FREE_BOARDS } from "./freeTier.js";
import { fetchJson } from "./types.js";

/**
 * The catalogue is the service's own curated 34-board list, served from
 * `GET https://api.hotlens.ai/v1/catalogue`. There is no paid upstream
 * pagination branch: a network failure must surface as an error rather than
 * silently widening discovery to boards the service does not read.
 */
const DISK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Fallback cid → vertical map, kept in step with the worker's
 * CATEGORY_CID table. The curated endpoint already publishes `groups`, so
 * this only covers a wire entry that omits it.
 */
const CID: Record<string, string> = {
  "1": "news",
  "2": "tech",
  "3": "ent",
  "4": "community",
  "5": "shopping",
  "6": "finance",
  "9": "government",
  "12": "newspaper",
  "-1": "general",
};

interface CatalogueWire {
  hashid?: string;
  name?: string;
  display?: string;
  domain?: string;
  logo?: string;
  cid?: string | number;
  category?: string;
  groups?: string[];
}

interface CatalogueFile {
  version: 2;
  source: "hotlens";
  fetchedAt: number;
  boards: Board[];
}

interface MemoryCatalogue {
  boards: Board[];
  fetchedAt: number;
  /** Where the cached copy originally came from, kept so the external contract never exposes the internal "memory" label. */
  origin: "network" | "disk";
}

let memory: MemoryCatalogue | null = null;

export function resetBoardCatalogueForTests(): void {
  memory = null;
}

function cachePath(): string {
  return process.env.HOTLENS_CATALOGUE_PATH || join(homedir(), ".hotlens", "boards.json");
}

function readDisk(): MemoryCatalogue | null {
  try {
    const file = JSON.parse(readFileSync(cachePath(), "utf8")) as Partial<CatalogueFile>;
    if (file.version !== 2 || file.source !== "hotlens") return null;
    if (!Array.isArray(file.boards) || file.boards.length === 0) return null;
    if (typeof file.fetchedAt !== "number" || Date.now() - file.fetchedAt >= DISK_TTL_MS) return null;
    return { boards: file.boards, fetchedAt: file.fetchedAt, origin: "disk" };
  } catch {
    return null;
  }
}

function writeDisk(boards: Board[]): void {
  try {
    const file: CatalogueFile = {
      version: 2,
      source: "hotlens",
      fetchedAt: Date.now(),
      boards,
    };
    mkdirSync(dirname(cachePath()), { recursive: true });
    writeFileSync(cachePath(), JSON.stringify(file));
  } catch {
    /* A read-only home directory must not turn a good network answer into an error. */
  }
}

function toBoard(node: CatalogueWire): Board | null {
  const hashid = node.hashid?.trim();
  if (!hashid) return null;
  const cid = String(node.cid ?? "-1");
  return {
    hashid,
    name: (node.name ?? "").trim(),
    display: (node.display ?? "").trim(),
    domain: (node.domain ?? "").trim(),
    ...(node.logo?.trim() ? { logo: node.logo.trim() } : {}),
    category: node.groups?.[0]?.trim() || CID[cid] || "general",
    ...(node.groups?.length ? { groups: node.groups } : {}),
    cid,
  };
}

async function fetchCatalogue(): Promise<Board[]> {
  const payload = await fetchJson<{ ok: boolean; data: CatalogueWire[] }>(
    "https://api.hotlens.ai/v1/catalogue",
  );
  const boards = (payload.data ?? []).map(toBoard).filter((b): b is Board => b !== null);
  if (boards.length === 0) throw new Error("HotLens returned an empty curated catalogue");
  return boards;
}

export interface CatalogueResult {
  boards: Board[];
  /** Where the list came from, so callers can say whether it might be stale. The internal memory hit is not exposed; it reports the cached copy's real origin. */
  source: "network" | "disk";
  fetchedAt: string;
}

export async function getBoardCatalogue(options: { refresh?: boolean } = {}): Promise<CatalogueResult> {
  if (!options.refresh) {
    if (memory && Date.now() - memory.fetchedAt <= DISK_TTL_MS) {
      return {
        boards: memory.boards,
        source: memory.origin,
        fetchedAt: new Date(memory.fetchedAt).toISOString(),
      };
    }
    const disk = readDisk();
    if (disk) {
      memory = disk;
      return {
        boards: disk.boards,
        source: "disk",
        fetchedAt: new Date(disk.fetchedAt).toISOString(),
      };
    }
  }

  const boards = await fetchCatalogue();
  memory = { boards, fetchedAt: Date.now(), origin: "network" };
  writeDisk(boards);
  return { boards, source: "network", fetchedAt: new Date(memory.fetchedAt).toISOString() };
}

// Join at read time so existing seven-day caches can use the current English labels.
const metadata = new Map(FREE_BOARDS.map(board => [board.hashid, board]));
export function boardMetadata(board: Board) {
  const local = metadata.get(board.hashid);
  return { label: local?.label, groups: board.groups ?? local?.groups ?? [board.category] };
}

export function findBoard(boards: Board[], query: string): Board | undefined {
  const q = query.trim().toLowerCase();
  if (!q) return undefined;
  // A domain can host multiple rankings. Never guess which one to cite.
  for (const match of [
    (b: Board) => b.hashid === query.trim(),
    (b: Board) => boardMetadata(b).label?.toLowerCase() === q,
    (b: Board) => b.domain.toLowerCase() === q,
    (b: Board) => b.name.toLowerCase() === q,
    (b: Board) => b.domain.toLowerCase().startsWith(q),
    (b: Board) => b.name.toLowerCase().includes(q),
  ]) {
    const hits = boards.filter(match);
    if (hits.length) return hits.length === 1 ? hits[0] : undefined;
  }
  return undefined;
}
