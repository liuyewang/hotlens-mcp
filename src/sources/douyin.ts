import type { HotItem } from "../types.js";
import { fetchJson, formatHeat, makeItem, type SourceAdapter } from "./types.js";

interface DouyinEntry {
  word?: string;
  hot_value?: number;
  position?: number;
  sentence_id?: string;
}

interface DouyinResponse {
  status_code?: number;
  data?: { word_list?: DouyinEntry[] };
}

/**
 * Douyin's web hot-search list is served as plain JSON to a browser-looking
 * request. It is the single loudest signal for what China is watching, so it
 * earns its place despite being the most fragile endpoint we depend on.
 */
export const douyin: SourceAdapter = {
  id: "douyin",
  label: "Douyin Hot Search",
  requiresCookie: false,

  async fetch(limit: number): Promise<HotItem[]> {
    const json = await fetchJson<DouyinResponse>(
      "https://www.douyin.com/aweme/v1/web/hot/search/list/?device_platform=webapp&aid=6383",
      {
        headers: {
          Referer: "https://www.douyin.com/",
          Accept: "application/json, text/plain, */*",
        },
      },
    );

    if (json.status_code !== 0) {
      throw new Error(`Douyin returned status ${json.status_code ?? "unknown"}`);
    }

    const entries = json.data?.word_list ?? [];

    return entries
      .filter((e) => Boolean(e.word))
      .slice(0, limit)
      .map((e, i) => {
        const title = String(e.word ?? "");
        const url = e.sentence_id
          ? `https://www.douyin.com/hot/${e.sentence_id}`
          : "https://www.douyin.com/hot";
        return makeItem("douyin", i + 1, title, url, formatHeat(e.hot_value));
      });
  },
};
