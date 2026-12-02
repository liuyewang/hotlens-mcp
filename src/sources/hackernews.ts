import type { HotItem } from "../types.js";
import { fetchJson, makeItem, type SourceAdapter } from "./types.js";

interface HnItem {
  id: number;
  title?: string;
  url?: string;
  score?: number;
  type?: string;
  deleted?: boolean;
}

const BASE = "https://hacker-news.firebaseio.com/v0";

export const hackernews: SourceAdapter = {
  id: "hackernews",
  label: "Hacker News",
  requiresCookie: false,

  async fetch(limit: number): Promise<HotItem[]> {
    const ids = await fetchJson<number[]>(`${BASE}/topstories.json`);
    const wanted = ids.slice(0, Math.min(limit, 30));

    const details = await Promise.all(
      wanted.map((id) => fetchJson<HnItem | null>(`${BASE}/item/${id}.json`).catch(() => null)),
    );

    return details
      .filter((d): d is HnItem => Boolean(d && !d.deleted && d.title))
      .slice(0, limit)
      .map((d, i) =>
        makeItem(
          "hackernews",
          i + 1,
          String(d.title),
          d.url ?? `https://news.ycombinator.com/item?id=${d.id}`,
          typeof d.score === "number" ? String(d.score) : undefined,
        ),
      );
  },
};
