import type { LlmConfig } from "../config.js";
import { chatJson } from "../enrich/llm.js";
import type { HotItem } from "../types.js";

/**
 * One headline, read by someone who does not read Chinese.
 *
 * `title_en` is a headline, not a translation: a literal rendering of a pun or
 * an in-group nickname is worse than useless to a foreign reader. `gloss` is
 * the single sentence that makes the headline legible — what it is, and why it
 * is on a hot list today.
 */
export interface BriefItem {
  rank: number;
  title: string;
  source_fetched_at?: string | null;
  url: string;
  heat?: string;
  title_en: string;
  gloss: string;
}

export interface BoardBrief {
  platform: string;
  platform_en: string;
  date: string;
  generated_at: string;
  model: string;
  items: BriefItem[];
  /** Items the model skipped. Kept visible rather than silently dropped. */
  missing?: number;
}

/** The five boards worth translating every day. Hacker News is already English. */
export const BRIEF_PLATFORMS: Array<{ id: string; label: string }> = [
  { id: "weibo", label: "Weibo Hot Search" },
  { id: "douyin", label: "Douyin Hot Search" },
  { id: "baidu", label: "Baidu Hot Search" },
  { id: "zhihu", label: "Zhihu Hot List" },
  { id: "bilibili", label: "Bilibili Ranking" },
];

const SYSTEM_PROMPT = `You explain Chinese trending topics to an English-speaking reader who knows nothing about China.

For every numbered headline you are given, return two fields:

- "en": a natural English headline. Translate the meaning, not the words. If the original is a pun, a nickname or internet slang, give the English that conveys the same effect, not a literal gloss.
- "gloss": ONE sentence, at most 25 words, saying what this is and why it would be trending. Use only what the headline itself states or unambiguously implies.

Hard rules:
- Never invent a name, number, date, cause or outcome that the headline does not contain.
- If a headline is genuinely ambiguous, describe what it literally says and stop. "Unclear from the headline" is an acceptable gloss.
- Do not editorialise, do not add background the headline does not support, do not explain Chinese politics or censorship.
- Keep "en" under 90 characters so it fits a card.

Return only JSON, no prose, in this exact shape:
{"items":[{"i":1,"en":"...","gloss":"..."}]}`;

interface RawBrief {
  items?: Array<{ i?: number; en?: string; gloss?: string }>;
}

function extractJson(text: string): RawBrief {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new Error(`No JSON object in the model reply: ${text.slice(0, 200)}`);
  }
  return JSON.parse(candidate.slice(start, end + 1)) as RawBrief;
}

/**
 * Translate and gloss one board's items in a single request.
 *
 * One call per board rather than one per item: a 20-item batch costs roughly
 * the same as three individual calls, and batching keeps the model's sense of
 * the board as a whole, which shows up in the glosses.
 */
export async function briefBoard(
  platform: string,
  label: string,
  items: HotItem[],
  date: string,
  config: LlmConfig,
): Promise<BoardBrief> {
  if (items.length === 0) {
    return {
      platform,
      platform_en: label,
      date,
      generated_at: new Date().toISOString(),
      model: config.model,
      items: [],
    };
  }

  const payload = items.map((item, index) => ({
    i: index + 1,
    t: item.title,
    ...(item.summary ? { d: item.summary.slice(0, 120) } : {}),
  }));

  const reply = await chatJson(
    config,
    [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content: `Board: ${label}\nDate: ${date}\nHeadlines:\n${JSON.stringify(payload)}`,
      },
    ],
    45000,
  );

  const parsed = extractJson(reply);
  const byIndex = new Map<number, { en: string; gloss: string }>();
  for (const row of parsed.items ?? []) {
    if (typeof row.i !== "number") continue;
    const en = (row.en ?? "").trim();
    const gloss = (row.gloss ?? "").trim();
    if (!en) continue;
    byIndex.set(row.i, { en, gloss });
  }

  const briefItems: BriefItem[] = [];
  let missing = 0;
  items.forEach((item, index) => {
    const hit = byIndex.get(index + 1);
    if (!hit) {
      missing += 1;
      return;
    }
    briefItems.push({
      rank: item.rank,
      title: item.title,
      source_fetched_at: item.source_fetched_at ?? null,
      url: item.url,
      ...(item.heat ? { heat: item.heat } : {}),
      title_en: hit.en,
      gloss: hit.gloss,
    });
  });

  return {
    platform,
    platform_en: label,
    date,
    generated_at: new Date().toISOString(),
    model: config.model,
    items: briefItems,
    ...(missing ? { missing } : {}),
  };
}
