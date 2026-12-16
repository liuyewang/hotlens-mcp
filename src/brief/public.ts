import { storyKey } from "../../site/js/story-key.js";
import { z } from "zod";
import { HOTLENS_FREE_BASE } from "../sources/freeTier.js";

const date = z.string().date();
const timestamp = z.string().datetime({ offset: true });
const edition = z.object({
  date,
  generated_at: timestamp,
  scope: z.literal("story").optional(),
  boards: z.array(z.object({
    platform: z.string().min(1),
    platform_en: z.string().trim().min(1).optional(),
    items: z.array(z.object({
      rank: z.number().int().positive(),
      title: z.string().trim().min(1),
      title_en: z.string().trim().min(1),
      gloss: z.string().trim().min(1),
      url: z.string().trim().url().regex(/^https?:\/\//i),
      source_fetched_at: timestamp.nullish().default(null),
      correction: z.object({ date, note: z.string().trim().min(1) }).optional().catch(undefined),
      story_url: z.string().optional().catch(undefined),
      heat: z.string().optional(),
    })).min(1),
  })).min(1),
});

const error = (text: string) => ({ isError: true as const, content: [{ type: "text" as const, text }] });

const briefBase = HOTLENS_FREE_BASE + "/brief";
function citation(day: string, board: string, key: string) {
  return {
    day, board,
    story_url: `https://hotlens.ai/?brief=${day}&board=${board}&story=${key}#story`,
    story_json_url: `${briefBase}/${day}/${board}/${key}`,
  };
}

// Accept only the two forms HotLens publishes. Never fetch a caller-supplied URL.
function parseStory(value: string) {
  // Some readers sort query fields and discard the fragment. Sort only
  // the raw fields so duplicate keys and unexpected encodings stay invalid.
  const web = /^https:\/\/hotlens\.ai\/\?([a-z0-9_=&-]+)(?:#story)?$/.exec(value);
  if (web) {
    const fields = web[1].split("&").sort().join("&");
    const parts = /^board=([a-z0-9_-]{1,64})&brief=([0-9-]{10})&story=([a-z0-9]{1,13})$/.exec(fields);
    if (parts && date.safeParse(parts[2]).success) return citation(parts[2], parts[1], parts[3]);
    return;
  }
  const match = /^https:\/\/api\.hotlens\.ai\/brief\/([0-9-]{10})\/([a-z0-9_-]{1,64})\/([a-z0-9]{1,13})$/.exec(value);
  if (match && date.safeParse(match[1]).success) return citation(match[1], match[2], match[3]);
}

export async function publicBrief(requested: string | undefined, platform: string | undefined, limit: number, storyUrl?: string) {
  if (requested !== undefined && !date.safeParse(requested).success) {
    return error("Provide a valid YYYY-MM-DD date or omit it for the latest public brief.");
  }
  const story = storyUrl === undefined ? undefined : parseStory(storyUrl);
  if (storyUrl !== undefined && !story) return error("Invalid story_url. Use a HotLens story link or single-story JSON URL.");
  if (story && ((requested && story.day !== requested) || (platform && story.board !== platform.toLowerCase()))) {
    return error("The date or platform conflicts with story_url.");
  }
  const url = story?.story_json_url ?? (requested ? briefBase + "/" + requested : briefBase);
  try {
    const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(8000), headers: { accept: "application/json" } });
    if (!res.ok) return error(`Public brief unavailable (HTTP ${res.status}) at ${url}.`);
    const parsed = edition.safeParse(await res.json());
    if (!parsed.success) return error("Invalid public brief at " + url);
    const day = parsed.data;
    if (requested && day.date !== requested) return error("Public brief date mismatch at " + url);
    if (story) {
      const [board] = day.boards;
      if (day.scope !== "story" || day.date !== story.day || day.boards.length !== 1 ||
          board.platform !== story.board || board.items.length !== 1) {
        return error("Public story mismatch at " + url);
      }
    } else if (day.scope === "story") return error("Expected a full public edition at " + url);
    const boards = day.boards.filter(b => !platform || b.platform === platform.toLowerCase());
    if (!boards.length) return error(`No matching platform in the ${day.date} public brief. Available: ${day.boards.map(b => b.platform).join(", ")}.`);
    // The limit spans all selected boards in edition order. A later board may get no rows.
    let remaining = limit;
    const coverage = boards.map(b => {
      const returned = Math.min(remaining, b.items.length);
      remaining -= returned;
      return { board: b.platform, available: b.items.length, returned };
    });
    const items = boards.flatMap((b, i) => {
      if (!coverage[i].returned) return [];
      // Check uniqueness before truncation, using the same source identity as the reader and Worker.
      const linkable = /^[a-z0-9_-]{1,64}$/.test(b.platform) &&
        boards.filter(other => other.platform === b.platform).length === 1;
      const keys = b.items.map(item => storyKey({
        rank: item.rank, original: item.title.replace(/\s+/g, " "), url: item.url,
      }));
      const counts = new Map<string, number>();
      for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
      return b.items.slice(0, coverage[i].returned).map(({ story_url, ...item }, index) => {
        const key = keys[index];
        const link = citation(day.date, b.platform, key);
        const valid = linkable && counts.get(key) === 1 && story_url === link.story_url;
        return { board: b.platform, platform_en: b.platform_en, ...item,
          ...(valid ? { story_url, story_json_url: link.story_json_url } : {}) };
      });
    });
    if (story && items[0]?.story_url !== story.story_url) return error("Public story mismatch at " + url);
    const payload = {
      source: "public_brief", source_url: story?.story_json_url ?? briefBase + "/" + day.date,
      ...(story ? { scope: "story" } : {}),
      date: day.date, generated_at: day.generated_at,
      note: "Selected stories with AI-generated English context. Check the edition date. A null source_fetched_at means the ranking time is unknown.",
      coverage, truncated: coverage.some(b => b.returned < b.available),
      count: items.length, items,
    };
    return { content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }] };
  } catch {
    return error("Could not read the public brief at " + url);
  }
}
