/**
 * R2 current 条件更新和逐榜合并（Task 3/4/5 共享）。
 *
 * 单榜 ack 或单榜分片写 current 时，必须先读既有 current 再合并：只替换
 * 本轮成功榜的条目，其余 last-good 榜的 items、source_fetched_at、降级标记
 * 原样保留；绝不能用只含本轮成功榜的分片覆盖其他 good 榜（§9.1）。
 */

export interface MergeBoard {
  hashid: string;
  items: unknown[];
  source_fetched_at?: string | null;
  [key: string]: unknown;
}

export interface MergeCurrentPayload {
  schema_version?: string;
  category?: string;
  boards: MergeBoard[];
  [key: string]: unknown;
}

/** 时间相同保留原数据。若无榜需更新，返回原对象以跳过 R2 写入。 */
export function mergeCurrentBoards(
  existing: MergeCurrentPayload | null,
  incoming: MergeBoard[],
  now = Date.now(),
): MergeCurrentPayload {
  const boards = existing && Array.isArray(existing.boards) ? [...existing.boards] : [];
  let changed = false;
  for (const board of incoming) {
    const index = boards.findIndex((entry) => entry.hashid === board.hashid);
    if (index >= 0) {
      const saved = boards[index];
      const previous = Date.parse(saved.source_fetched_at ?? "");
      const next = Date.parse(board.source_fetched_at ?? "");
      const attempted = Date.parse(String(board.last_attempt_at ?? ""));
      const priorAttempt = Date.parse(String(saved.last_attempt_at ?? ""));
      if (board.items.length && next <= now && !(previous <= now && previous >= next)) {
        // Delayed uploads can improve last-good content while still predating
        // the latest failure. A later receipt alone does not prove recovery.
        const keepFailure = saved.degraded && next < priorAttempt && priorAttempt <= now &&
          !(board.degraded && attempted <= now && attempted >= priorAttempt);
        boards[index] = keepFailure ? {
          ...board, degraded: true, stale: true,
          last_attempt_at: saved.last_attempt_at, last_error: saved.last_error,
        } : board;
      } else {
        // 旧采集器可能在读取 last-good 后遇到另一个写入者。只合并较新的失败标记，
        // 不让它提交的旧副本或空榜替换已发布内容。
        if (!board.degraded || !(attempted <= now) || previous >= attempted || priorAttempt >= attempted) continue;
        boards[index] = {
          ...saved, degraded: true, stale: true,
          last_attempt_at: board.last_attempt_at, last_error: board.last_error,
        };
      }
    } else {
      boards.push(board);
    }
    changed = true;
  }
  if (!changed && existing) return existing;
  return { ...(existing ?? {}), boards };
}

/** attempted/succeeded 描述本次采集，served/degraded 描述合并后可读的全部榜。 */
export function mergePublishedShard(
  current: MergeCurrentPayload | null,
  incoming: MergeCurrentPayload & { counts?: { attempted: number; succeeded: number } },
): MergeCurrentPayload {
  const merged = mergeCurrentBoards(current, incoming.boards);
  if (merged === current) return current;
  const { boards } = merged;
  const now = Date.now();
  const latest = Math.max(0, ...[
    current?.generated_at,
    incoming.generated_at,
    ...boards.map((board) => board.source_fetched_at),
  ].map((time) => Date.parse(String(time ?? ""))).filter((ms) => ms <= now));
  return {
    ...incoming,
    boards,
    generated_at: latest ? new Date(latest).toISOString() : null,
    counts: incoming.counts && {
      ...incoming.counts,
      served: boards.filter((board) => board.items.length).length,
      degraded: boards.filter((board) => board.degraded).length,
    },
  };
}

export interface SnapshotBucket {
  get(key: string): Promise<{ etag?: string; json(): Promise<unknown> } | null>;
  put(key: string, value: string, options?: {
    httpMetadata?: { contentType?: string };
    onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string };
  }): Promise<unknown>;
}

/** R2 current 还可能由其他采集路径更新。只在 ETag 冲突时重读合并，读取异常绝不按空榜处理。 */
export async function updateCurrent(
  bucket: SnapshotBucket,
  key: string,
  merge: (existing: MergeCurrentPayload | null) => MergeCurrentPayload | null | Promise<MergeCurrentPayload | null>,
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const object = await bucket.get(key);
    const current = object ? await object.json() as MergeCurrentPayload : null;
    if (object && !Array.isArray(current?.boards)) throw new Error("Invalid current snapshot");
    const next = await merge(current);
    if (!next || next === current) return;
    const result = await bucket.put(key, JSON.stringify(next), {
      httpMetadata: { contentType: "application/json" },
      onlyIf: object?.etag ? { etagMatches: object.etag } : { etagDoesNotMatch: "*" },
    });
    if (result !== null) return;
  }
  throw new Error("Current snapshot changed during publication");
}
