/**
 * R2 current 合并纯函数（Task 3/4/5 共享）。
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

/** 合并既有 current 与本轮 incoming 榜；返回可直接落盘的 current payload。 */
export function mergeCurrentBoards(
  existing: MergeCurrentPayload | null,
  incoming: MergeBoard[],
): MergeCurrentPayload {
  const boards = existing && Array.isArray(existing.boards) ? [...existing.boards] : [];
  for (const board of incoming) {
    const index = boards.findIndex((entry) => entry.hashid === board.hashid);
    if (index >= 0) {
      boards[index] = board;
    } else {
      boards.push(board);
    }
  }
  return { ...(existing ?? {}), boards };
}
