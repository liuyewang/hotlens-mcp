import type { HotItem } from "../types.js";
import { fetchJson, makeItem, type SourceAdapter } from "./types.js";

interface JuejinArticle {
  article_id?: string;
  title?: string;
  user_index?: number;
}

interface JuejinFeed {
  item_info?: { article_info?: JuejinArticle };
}

interface JuejinResponse {
  err_no: number;
  err_msg?: string;
  data?: JuejinFeed[];
}

export const juejin: SourceAdapter = {
  id: "juejin",
  label: "Juejin Feed",
  requiresCookie: false,

  async fetch(limit: number): Promise<HotItem[]> {
    const json = await fetchJson<JuejinResponse>(
      "https://api.juejin.cn/recommend_api/v1/article/recommend_all_feed",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id_type: 2,
          client_type: 2608,
          sort_type: 200,
          cursor: "0",
          limit,
        }),
      },
    );

    if (json.err_no !== 0) {
      throw new Error(`Juejin returned err_no ${json.err_no}: ${json.err_msg ?? ""}`);
    }

    return (json.data ?? [])
      .map((f) => f.item_info?.article_info)
      .filter((a): a is JuejinArticle => Boolean(a?.title))
      .slice(0, limit)
      .map((a, i) =>
        makeItem(
          "juejin",
          i + 1,
          String(a.title),
          `https://juejin.cn/post/${a.article_id ?? ""}`,
          typeof a.user_index === "number" ? a.user_index.toFixed(1) : undefined,
        ),
      );
  },
};
