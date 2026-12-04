/**
 * 从统一注册表 + 展示元数据生成对外公开的 boards manifest。
 *
 * 纯函数：不读文件、不发请求；输入 registry/meta，输出只含公开字段的对象。
 * 内部采集来源、目标、阈值、路径等一律不进入输出。
 */

const ORDER = ["news", "tech", "ent", "community", "shopping", "finance", "government", "newspaper", "general"];
const KINDS = new Set(["video", "social", "commerce", "news", "publication", "general"]);

export function buildBoardsManifest(registry, meta) {
  const seen = new Set();
  const boards = registry.boards.map((board) => {
    const presentation = meta.presentation?.[board.hashid];
    if (!presentation) throw new Error(`missing presentation: ${board.hashid}`);
    if (!KINDS.has(presentation.display_kind) || typeof presentation.ranked !== "boolean") {
      throw new Error(`invalid presentation: ${board.hashid}`);
    }
    if (seen.has(board.hashid)) throw new Error(`duplicate board: ${board.hashid}`);
    seen.add(board.hashid);
    return {
      hashid: board.hashid,
      label: meta.boards[board.hashid],
      name: board.name,
      domain: board.domain,
      categories: board.categories,
      display_kind: presentation.display_kind,
      ranked: presentation.ranked,
    };
  });
  const stale = Object.keys(meta.presentation ?? {}).filter((id) => !seen.has(id));
  if (stale.length) throw new Error(`stale presentation: ${stale.join(",")}`);
  return {
    schema_version: 1,
    categories: ORDER.map((id) => ({ id, label: meta.verticals[id] })),
    boards,
  };
}
