import type { HotItem } from "../types.js";
import { fetchJson, formatHeat, makeItem, type SourceAdapter } from "./types.js";

interface WeiboEntry {
  word?: string;
  note?: string;
  num?: number;
  realpos?: number;
  label_name?: string;
}

interface WeiboResponse {
  ok?: number;
  data?: { realtime?: WeiboEntry[] };
}

/**
 * Weibo's side-bar hot search is public JSON, but it returns 403 to any
 * client that looks like a bare script: a browser User-Agent and a weibo.com
 * Referer are both required. No login cookie is needed today.
 */
export const weibo: SourceAdapter = {
  id: "weibo",
  label: "Weibo Hot Search",
  requiresCookie: false,

  async fetch(limit: number): Promise<HotItem[]> {
    const json = await fetchJson<WeiboResponse>(
      "https://weibo.com/ajax/side/hotSearch",
      {
        headers: {
          Referer: "https://weibo.com/",
          Accept: "application/json, text/plain, */*",
        },
      },
    );

    if (json.ok !== 1) {
      throw new Error("Weibo returned a non-ok payload");
    }

    const entries = json.data?.realtime ?? [];

    return entries
      .filter((e) => Boolean(e.word ?? e.note))
      .slice(0, limit)
      .map((e, i) => {
        const title = String(e.word ?? e.note ?? "");
        const query = encodeURIComponent(`#${title}#`);
        return makeItem(
          "weibo",
          i + 1,
          title,
          `https://s.weibo.com/weibo?q=${query}`,
          formatHeat(e.num),
        );
      });
  },
};
