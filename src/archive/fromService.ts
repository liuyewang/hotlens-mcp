import type { HotItem } from "../types.js";
import { makeItem } from "../sources/types.js";

/** Board identities shared by the archive reader and category brief matching. */
export const SERVICE_BOARDS: Record<string, string> = {
  weibo: "KqndgxeLl9",
  douyin: "DpQvNABoNE",
  zhihu: "mproPpoq6O",
  bilibili: "74KvxwokxM",
};

export interface ServiceBoardResponse {
  error?: boolean;
  msg?: string;
  generated_at?: string;
  data?: {
    source_fetched_at?: string | null;
    items?: Array<Record<string, unknown>>;
  };
}

function validIso(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/** Convert one Worker response without substituting archive arrival time. */
export function parseServiceBoard(platform: string, payload: ServiceBoardResponse): HotItem[] {
  const raw = payload.data?.items;
  if (payload.error || !raw?.length) throw new Error(payload.msg ?? "no items");
  const sourceTime = payload.data?.source_fetched_at;
  const collectionTime = validIso(sourceTime)
    ? sourceTime
    : validIso(payload.generated_at)
      ? payload.generated_at
      : null;
  if (!collectionTime) throw new Error("board has items but no valid source collection time; refusing to archive it as fresh");

  return raw.map((item, index) => ({
    ...makeItem(
      platform,
      Number(item.rank) || index + 1,
      String(item.title ?? ""),
      String(item.url ?? ""),
      typeof item.extra === "string" ? item.extra : undefined,
      typeof item.description === "string" ? item.description : undefined,
      typeof item.thumbnail === "string" ? item.thumbnail : undefined,
    ),
    fetched_at: collectionTime,
    source_fetched_at: validIso(sourceTime) ? sourceTime : null,
  }));
}
