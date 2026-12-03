/**
 * Push snapshots into the KV namespace the Worker reads from.
 *
 * Six category keys plus one small index. That is seven writes per run, twelve
 * a day at two runs -- deliberately far inside the free-tier KV write budget,
 * which is 1,000/day. The obvious alternative, one key per board, would be
 * ~1,760 writes per run and would blow that budget on the first pass.
 *
 * The index exists so a lookup by hashid does not have to fetch all six
 * megabyte-sized category blobs to find which one holds the board.
 */
import type { Snapshot, SnapshotCategory } from "./build.js";

const CF_API = "https://api.cloudflare.com/client/v4";

export interface UploadConfig {
  token: string;
  accountId: string;
  namespaceId: string;
}

export function uploadConfigFromEnv(): UploadConfig {
  if (process.env.HOTLENS_ALLOW_LEGACY_KV !== "1") {
    throw new Error(
      "The bulk category-shard uploader is legacy and can overwrite snapshot:index. " +
      "Use the R2 ingest pipeline; set HOTLENS_ALLOW_LEGACY_KV=1 only during an explicit KV migration.",
    );
  }
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const namespaceId = process.env.CLOUDFLARE_KV_NAMESPACE_ID ?? "21ecc4bba8ce4154af601fa04a694239";
  if (!token) throw new Error("CLOUDFLARE_API_TOKEN is not set; cannot upload");
  if (!accountId) throw new Error("CLOUDFLARE_ACCOUNT_ID is not set; cannot upload");
  return { token, accountId, namespaceId };
}

async function putValue(cfg: UploadConfig, key: string, body: string): Promise<void> {
  const url = `${CF_API}/accounts/${cfg.accountId}/storage/kv/namespaces/${cfg.namespaceId}/values/${encodeURIComponent(key)}`;
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      "content-type": "text/plain",
    },
    body,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`KV PUT ${key} failed: ${res.status} ${text.slice(0, 200)}`);
  }
}

/**
 * Boards per shard.
 *
 * One blob per vertical was the first design and it was wrong: a `news` blob
 * holding 441 boards is ~1 MB, so answering "what is on Weibo" would download
 * every news board in the catalogue. Sharding at 50 keeps a single-board answer
 * near 80 KB while keeping the write count at ~39 per run -- still 78 a day
 * against a 1,000/day budget.
 */
const SHARD_SIZE = 50;

function shardOf(index: number): number {
  return Math.floor(index / SHARD_SIZE);
}

export interface UploadReport {
  keys: number;
  shards: Record<string, number>;
}

export interface IndexPayload {
  generated_at: string;
  categories: Record<string, { count: number; ok: number; shards: number }>;
  /** hashid -> "category:shard", so one lookup reads two small keys, not six big ones. */
  boards: Record<string, string>;
}

/** Split each category into shards of at most SHARD_SIZE boards. */
export function shardSnapshots(snapshots: Snapshot[]): Array<{ key: string; body: string; count: number }> {
  const out: Array<{ key: string; body: string; count: number }> = [];
  for (const snap of snapshots) {
    for (let i = 0; i < snap.boards.length; i += SHARD_SIZE) {
      const slice = snap.boards.slice(i, i + SHARD_SIZE);
      const shard = shardOf(i);
      out.push({
        key: `snapshot:${snap.category}:${shard}`,
        body: JSON.stringify({
          category: snap.category,
          shard,
          generated_at: snap.generated_at,
          boards: slice,
        }),
        count: slice.length,
      });
    }
  }
  return out;
}

export function buildIndex(snapshots: Snapshot[]): IndexPayload {
  const categories: IndexPayload["categories"] = {};
  const boards: Record<string, string> = {};
  for (const snap of snapshots) {
    categories[snap.category] = {
      count: snap.attempted,
      ok: snap.ok,
      shards: Math.ceil(snap.boards.length / SHARD_SIZE),
    };
    snap.boards.forEach((board, i) => {
      boards[board.hashid] = `${snap.category}:${shardOf(i)}`;
    });
  }
  return {
    generated_at: snapshots[0]?.generated_at ?? new Date().toISOString(),
    categories,
    boards,
  };
}

/**
 * Upload every shard, then the index last.
 *
 * Order matters: the index is what tells readers a shard exists, so it must
 * never point at a blob that has not landed yet. Writing it last means a
 * half-finished run is invisible rather than dangling.
 */
export async function uploadSnapshots(
  cfg: UploadConfig,
  snapshots: Snapshot[],
  log: (line: string) => void = () => {},
): Promise<IndexPayload> {
  const shards = shardSnapshots(snapshots);
  for (const shard of shards) {
    const kb = (shard.body.length / 1024).toFixed(0);
    await putValue(cfg, shard.key, shard.body);
    log(`  uploaded ${shard.key} (${kb} KB, ${shard.count} boards)`);
  }
  const index = buildIndex(snapshots);
  await putValue(cfg, "snapshot:index", JSON.stringify(index));
  log(`  uploaded snapshot:index (${Object.keys(index.boards).length} boards, ${shards.length} shards)`);
  return index;
}

export type { Snapshot, SnapshotCategory };
