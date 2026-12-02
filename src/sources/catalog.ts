import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Board } from "../types.js";
import { loadConfig } from "../config.js";
import { fetchJson } from "./types.js";

/**
 * The aggregator's catalogue endpoint is free, but it is paginated at 100 per
 * page and held at least 800 boards on 2026-12-02, so walking it costs eight
 * requests. Caching it for a week turns that into a rounding error; caching it
 * on disk means a restart does not pay for it again.
 */
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PAGES = 40;

/**
 * Verbatim from the provider's documentation, which publishes the cid table
 * with the free /nodes response. Do not "improve" these names: a caller who
 * read the docs will write `ent` and `wxmp`, and a prettier alias makes their
 * query return nothing.
 *
 *   news 综合 / tech 科技 / ent 娱乐 / community 社区 / shopping 购物
 *   finance 财经 / developer 开发者 / university 大学 / organization 政务
 *   blog 博客专栏 / wxmp 微信公众号 / epaper 电子报 / design 设计
 *   other 其他 / widget 小工具
 */
const CID_CATEGORY: Record<string, string> = {
  "1": "news",
  "2": "tech",
  "3": "ent",
  "4": "community",
  "5": "shopping",
  "6": "finance",
  "7": "developer",
  "8": "university",
  "9": "organization",
  "10": "blog",
  "11": "wxmp",
  "12": "epaper",
  "13": "design",
  "0": "other",
  "-1": "widget",
};

interface RawNode {
  hashid?: string;
  name?: string;
  display?: string;
  domain?: string;
  logo?: string;
  cid?: string | number;
}

interface NodesResponse {
  error?: boolean;
  /**
   * An array on success. On refusal the API returns `{}` here and an HTTP 200,
   * so never assume this is iterable.
   */
  data?: RawNode[] | Record<string, never>;
  msg?: string;
  status?: number;
}

interface CatalogueFile {
  fetchedAt: number;
  boards: Board[];
}

let memory: CatalogueFile | null = null;

function cachePath(): string {
  return process.env.HOTLENS_CATALOGUE_PATH || join(homedir(), ".hotlens", "boards.json");
}

function readDisk(): CatalogueFile | null {
  try {
    const raw = readFileSync(cachePath(), "utf8");
    const parsed = JSON.parse(raw) as CatalogueFile;
    if (!Array.isArray(parsed.boards) || parsed.boards.length === 0) return null;
    if (Date.now() - parsed.fetchedAt > CACHE_TTL_MS) return null;
    // `category` is derived from cid, never a stored truth: a cache written
    // before the names were corrected must not keep serving the old words.
    return {
      fetchedAt: parsed.fetchedAt,
      boards: parsed.boards.map((board) => ({
        ...board,
        category: CID_CATEGORY[String(board.cid)] ?? "other",
      })),
    };
  } catch {
    return null;
  }
}

function writeDisk(file: CatalogueFile): void {
  try {
    const path = cachePath();
    mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    writeFileSync(path, JSON.stringify(file));
  } catch {
    // A read-only home directory should degrade to in-memory caching, not fail.
  }
}

function toBoard(node: RawNode): Board | null {
  const hashid = node.hashid?.trim();
  if (!hashid) return null;
  const cid = String(node.cid ?? "0");
  return {
    hashid,
    name: (node.name ?? "").trim(),
    display: (node.display ?? "").trim(),
    domain: (node.domain ?? "").trim(),
    ...(node.logo?.trim() ? { logo: node.logo.trim() } : {}),
    category: CID_CATEGORY[cid] ?? "other",
    cid,
  };
}

async function fetchCatalogue(): Promise<Board[]> {
  const key = loadConfig().tophubKey;
  if (!key) {
    throw new Error(
      "The board catalogue needs HOTLENS_TOPHUB_KEY. It costs no credits to list, but the endpoint still requires a key. Without one, only the six keyless platforms are available.",
    );
  }

  const boards = new Map<string, Board>();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const json = await fetchJson<NodesResponse>(
      `https://api.tophubdata.com/nodes?p=${page}`,
      { headers: { Authorization: key } },
      15000,
    );
    // Refusals arrive as HTTP 200 with data:{}. Reading `data` as an array
    // would throw "not iterable", which tells the user nothing useful.
    if (json.error) {
      const detail = json.msg ?? `status ${json.status ?? "unknown"}`;
      if (json.status === 100201 || /授权|authoriz/i.test(detail)) {
        throw new Error(
          `HOTLENS_TOPHUB_KEY was rejected by the catalogue endpoint (${detail}). Check the key, then retry.`,
        );
      }
      if (json.status === 100300) {
        throw new Error(`Aggregator balance is exhausted (${detail}). Top up to list boards.`);
      }
      throw new Error(`The catalogue endpoint refused the request: ${detail}`);
    }

    const nodes = Array.isArray(json.data) ? json.data : [];
    for (const node of nodes) {
      const board = toBoard(node);
      if (board) boards.set(board.hashid, board);
    }
    // The documented stop condition: a short page means the end.
    if (nodes.length < 100) break;
  }

  if (boards.size === 0) {
    throw new Error("The board catalogue came back empty. The upstream layout may have changed.");
  }
  return [...boards.values()];
}

export interface CatalogueResult {
  boards: Board[];
  /** Where the list came from, so callers can say whether it might be stale. */
  source: "memory" | "disk" | "network";
  fetchedAt: string;
}

export async function getBoardCatalogue(options: { refresh?: boolean } = {}): Promise<CatalogueResult> {
  if (!options.refresh) {
    if (memory && Date.now() - memory.fetchedAt <= CACHE_TTL_MS) {
      return {
        boards: memory.boards,
        source: "memory",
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
  memory = { fetchedAt: Date.now(), boards };
  writeDisk(memory);
  return { boards, source: "network", fetchedAt: new Date(memory.fetchedAt).toISOString() };
}

export function findBoard(boards: Board[], query: string): Board | undefined {
  const q = query.trim().toLowerCase();
  if (!q) return undefined;
  return (
    boards.find((b) => b.hashid === query.trim()) ??
    boards.find((b) => b.domain.toLowerCase() === q) ??
    boards.find((b) => b.domain.toLowerCase().startsWith(q)) ??
    boards.find((b) => b.name.toLowerCase() === q) ??
    boards.find((b) => b.name.includes(query.trim()))
  );
}
