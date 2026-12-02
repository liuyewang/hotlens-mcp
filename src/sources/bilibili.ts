import type { HotItem } from "../types.js";
import { fetchJson, makeItem, type SourceAdapter } from "./types.js";

interface BiliVideo {
  title?: string;
  bvid?: string;
  short_link_v2?: string;
  stat?: { view?: number };
}

interface BiliResponse {
  code: number;
  message?: string;
  data?: { list?: BiliVideo[] };
}

/**
 * Bilibili rejects requests without a Referer (returns code -352), so the
 * header is not optional here.
 */
export const bilibili: SourceAdapter = {
  id: "bilibili",
  label: "Bilibili Ranking",
  requiresCookie: false,

  async fetch(limit: number): Promise<HotItem[]> {
    const json = await fetchJson<BiliResponse>(
      "https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all",
      { headers: { Referer: "https://www.bilibili.com/" } },
    );

    if (json.code !== 0) {
      throw new Error(`Bilibili returned code ${json.code}: ${json.message ?? ""}`);
    }

    return (json.data?.list ?? []).slice(0, limit).map((v, i) =>
      makeItem(
        "bilibili",
        i + 1,
        String(v.title ?? ""),
        v.short_link_v2 ?? (v.bvid ? `https://www.bilibili.com/video/${v.bvid}` : ""),
        v.stat?.view ? String(v.stat.view) : undefined,
      ),
    );
  },
};
