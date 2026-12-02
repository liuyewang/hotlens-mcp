import type { HotItem } from "../types.js";
import { fetchJson, makeItem, type SourceAdapter } from "./types.js";

interface AlgoliaHit {
  objectID?: string;
  title?: string;
  url?: string | null;
  points?: number | null;
  story_text?: string | null;
}

interface AlgoliaResponse {
  hits?: AlgoliaHit[];
}

/**
 * Algolia's front_page index, not the firebase topstories feed.
 *
 * The firebase route needs one request per story: 50 stories meant 51 requests
 * fired at the same host at once, which is a reliable way to get throttled. The
 * board failed intermittently while the same thing by hand returned 200 in
 * 1.4s. Algolia answers with the whole page in one call.
 */
const ENDPOINT = "https://hn.algolia.com/api/v1/search";

export const hackernews: SourceAdapter = {
  id: "hackernews",
  label: "Hacker News",
  requiresCookie: false,

  async fetch(limit: number): Promise<HotItem[]> {
    const wanted = Math.min(limit, 50);
    const json = await fetchJson<AlgoliaResponse>(
      `${ENDPOINT}?tags=front_page&hitsPerPage=${wanted}`,
      undefined,
      12000,
    );

    return (json.hits ?? [])
      .filter((hit) => Boolean(hit.title))
      .slice(0, wanted)
      .map((hit, index) =>
        makeItem(
          "hackernews",
          index + 1,
          String(hit.title),
          hit.url || `https://news.ycombinator.com/item?id=${hit.objectID ?? ""}`,
          typeof hit.points === "number" ? String(hit.points) : undefined,
        ),
      );
  },
};
