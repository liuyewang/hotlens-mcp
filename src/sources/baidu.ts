import type { HotItem } from "../types.js";
import { fetchText, formatHeat, makeItem, type SourceAdapter } from "./types.js";

interface BaiduEntry {
  query?: string;
  word?: string;
  desc?: string;
  rawUrl?: string;
  url?: string;
  appUrl?: string;
  hotScore?: string;
}

/** Baidu ships its score as a decimal string ("7811923"); normalize it like the rest. */
function toHeat(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? formatHeat(n) : raw;
}

interface BaiduCard {
  component?: string;
  content?: BaiduEntry[];
}

/**
 * Baidu embeds its board payload in an HTML comment:
 *   <!--s-data:{"data":{"cards":[{"component":"rankList","content":[...]}]}}-->
 * This is a single-card page today; if Baidu adds cards we only take the
 * rankList one so novel/movie boards do not leak into the hot search list.
 */
export const baidu: SourceAdapter = {
  id: "baidu",
  label: "Baidu Hot Search",
  requiresCookie: false,

  async fetch(limit: number): Promise<HotItem[]> {
    const html = await fetchText("https://top.baidu.com/board?tab=realtime");
    const match = html.match(/<!--s-data:([\s\S]*?)-->/);
    if (!match) {
      throw new Error("Unexpected page: no s-data block found");
    }

    const payload = JSON.parse(match[1]) as {
      data?: { cards?: BaiduCard[] };
    };
    const cards = payload.data?.cards ?? [];
    const card = cards.find((c) => c.component === "rankList") ?? cards[0];
    const entries = card?.content ?? [];

    return entries
      .filter((e) => Boolean(e.query ?? e.word))
      .slice(0, limit)
      .map((e, i) =>
        makeItem(
          "baidu",
          i + 1,
          String(e.query ?? e.word ?? ""),
          String(e.rawUrl ?? e.url ?? e.appUrl ?? ""),
          toHeat(e.hotScore),
        ),
      );
  },
};
