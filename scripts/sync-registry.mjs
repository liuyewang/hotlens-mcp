#!/usr/bin/env node
// Generate every board-list mirror from registry/boards.json.
// Run `node scripts/sync-registry.mjs --check` in CI to reject hand-edited drift.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const check = process.argv.includes("--check");
const registryPath = new URL("registry/boards.json", root);
const registry = JSON.parse(readFileSync(registryPath, "utf8"));
const allowed = new Set(["news", "tech", "ent", "community", "shopping", "finance", "government", "newspaper", "general"]);

function validate() {
  if (registry.schema_version !== 1 || !Array.isArray(registry.boards)) throw new Error("invalid registry envelope");
  const ids = new Set();
  for (const board of registry.boards) {
    if (!board.hashid || ids.has(board.hashid)) throw new Error(`duplicate or missing hashid: ${board.hashid}`);
    ids.add(board.hashid);
    if (!board.name || !board.display || !board.domain) throw new Error(`incomplete board metadata: ${board.hashid}`);
    if (!allowed.has(board.primary_category) || !Array.isArray(board.categories) || board.categories.length === 0) {
      throw new Error(`invalid categories: ${board.hashid}`);
    }
    if (!board.categories.includes(board.primary_category)) throw new Error(`primary category is not a member: ${board.hashid}`);
    for (const category of board.categories) if (!allowed.has(category)) throw new Error(`unknown category ${category}: ${board.hashid}`);
    if (!["tophub", "rebang"].includes(board.source)) throw new Error(`unknown source: ${board.hashid}`);
    if (board.source === "rebang" && !board.rebang?.url) throw new Error(`missing rebang target: ${board.hashid}`);
  }
}
validate();

const boards = registry.boards.map((board) => ({
  ...board,
  fresh_after_minutes: board.fresh_after_minutes ?? registry.defaults[board.source].fresh_after_minutes,
  min_items: board.min_items ?? registry.defaults[board.source].min_items,
}));

const labels = JSON.parse(readFileSync(new URL("scripts/boards-meta.json", root), "utf8")).boards;
for (const board of boards) {
  if (!labels[board.hashid]?.trim()) throw new Error(`Missing English label: ${board.hashid}`);
}
const freeBoards = boards.map((board) => ({
  hashid: board.hashid,
  label: labels[board.hashid],
  name: board.name,
  display: board.display,
  domain: board.domain,
  category: board.primary_category,
  groups: board.categories,
  ...(board.direct_platform ? { directPlatform: board.direct_platform } : {}),
  freshAfterMinutes: board.fresh_after_minutes,
  minItems: board.min_items,
}));

const freeTier = `// GENERATED FROM registry/boards.json and scripts/boards-meta.json by scripts/sync-registry.mjs.
// Do not edit by hand. Run npm run sync:registry after changing the registry.

import { hasSnapshotBoards, readSnapshotCache, writeSnapshotCache } from "./snapshotCache.js";

export const HOTLENS_FREE_BASE = "https://api.hotlens.ai";

export const FREE_CATEGORIES = ["news", "tech", "ent", "community", "shopping", "finance", "government", "newspaper", "general"] as const;
export type FreeCategory = (typeof FREE_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<FreeCategory, string> = {
  news: "News & media",
  tech: "Tech & product",
  ent: "Video & entertainment",
  community: "Communities & forums",
  shopping: "E-commerce bestsellers",
  finance: "Finance & investing",
  government: "Government & statistics",
  newspaper: "Newspaper front pages",
  general: "Broadly hot across topics",
};

export interface FreeBoard {
  hashid: string;
  label: string;
  name: string;
  display: string;
  domain: string;
  category: FreeCategory;
  groups: FreeCategory[];
  directPlatform?: string;
  freshAfterMinutes: number;
  minItems: number;
}

export const FREE_BOARDS: FreeBoard[] = ${JSON.stringify(freeBoards, null, 2)};

export function boardsInCategory(category: FreeCategory, limit = 3): FreeBoard[] {
  return FREE_BOARDS.filter((board) => board.groups.includes(category)).slice(0, limit);
}

export function populatedCategories(): string[] {
  return FREE_CATEGORIES.filter((category) => FREE_BOARDS.some((board) => board.groups.includes(category)));
}

export interface SnapshotItem {
  rank: number;
  title: string;
  url: string;
  extra?: string;
  description?: string;
  thumbnail?: string;
  published_at?: string;
  duration_sec?: number;
  interactions?: {
    views?: string;
    likes?: string;
    comments?: string;
    saves?: string;
  };
}

export interface SnapshotBoard extends FreeBoard {
  items: SnapshotItem[];
  error?: string;
  source_fetched_at?: string | null;
  last_success_at?: string;
  last_attempt_at?: string;
  degraded?: boolean;
  stale?: boolean;
  last_error?: string;
}

export interface CategorySnapshot {
  category: string;
  generated_at: string;
  attempted: number;
  ok: number;
  stale?: boolean;
  degraded?: boolean;
  source?: "network" | "disk";
  warning?: string;
  boards: SnapshotBoard[];
}

export async function fetchCategorySnapshot(category: string, timeoutMs = 12000, boards = 3): Promise<CategorySnapshot> {
  try {
    // Preserve the default cache coverage even when the caller displays fewer rows.
    const query = boards > 3 ? \`?boards=\${boards}\` : "";
    const res = await fetch(\`\${HOTLENS_FREE_BASE}/v1/snapshot/\${category}\${query}\`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(\`free snapshot returned HTTP \${res.status}\`);
    const body = (await res.json()) as { data?: CategorySnapshot };
    if (!hasSnapshotBoards(body.data?.boards) || body.data.category !== category) throw new Error("free snapshot returned an unexpected shape");
    writeSnapshotCache(category, body.data);
    return { ...body.data, source: "network" };
  } catch (error) {
    const cached = readSnapshotCache<CategorySnapshot>(category);
    if (cached) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        ...cached,
        source: "disk",
        stale: true,
        warning: \`Live snapshot failed (\${detail}); serving the last successful local copy from \${cached.generated_at}.\`,
      };
    }
    throw error;
  }
}
`;

const watchlist = `${JSON.stringify({
  _comment: "GENERATED FROM registry/boards.json. Tophub-owned boards only; rebang boards are collected separately.",
  boards: boards.filter((board) => board.source === "tophub").map((board) => ({
    hashid: board.hashid,
    name: board.name,
    display: board.display,
    domain: board.domain,
    group: board.primary_category,
    groups: board.categories,
    origin: "tophub",
  })),
}, null, 2)}\n`;

const rebangTargets = `${JSON.stringify(boards.filter((board) => board.source === "rebang").map((board) => ({
  key: board.rebang.key,
  hashid: board.hashid,
  name: board.name,
  display: board.display,
  domain: board.domain,
  group: board.primary_category,
  groups: board.categories,
  url: board.rebang.url,
  waitFor: board.rebang.wait_for,
  heading: board.rebang.heading,
  kind: board.rebang.kind,
  minItems: board.min_items,
})), null, 2)}\n`;

const workerRegistry = `// GENERATED FROM registry/boards.json by scripts/sync-registry.mjs.
export const BOARD_REGISTRY = ${JSON.stringify(boards, null, 2)} as const;
export type RegistryBoard = (typeof BOARD_REGISTRY)[number];
export const REGISTRY_BY_ID: Record<string, RegistryBoard> = Object.fromEntries(
  BOARD_REGISTRY.map((board) => [board.hashid, board]),
) as Record<string, RegistryBoard>;
`;

const outputs = new Map([
  ["src/sources/freeTier.ts", freeTier],
  ["ops/watchlist.json", watchlist],
  ["ops/ego/rebang-targets.json", rebangTargets],
  ["worker/src/registry.ts", workerRegistry],
]);

let drift = false;
for (const [relative, content] of outputs) {
  const url = new URL(relative, root);
  let current = null;
  try { current = readFileSync(url, "utf8"); } catch { /* missing is drift */ }
  if (current === content) continue;
  drift = true;
  if (check) {
    console.error(`OUT OF DATE: ${relative}`);
  } else {
    writeFileSync(url, content);
    console.log(`generated ${relative}`);
  }
}

if (check && drift) process.exit(1);
if (!drift) console.log("registry outputs are up to date");

// Keep this import used in ESM builds that rewrite stack traces.
void fileURLToPath;
