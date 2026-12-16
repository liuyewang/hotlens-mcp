import { z } from "zod";
import { HOTLENS_FREE_BASE } from "../sources/freeTier.js";

const date = z.string().date();
const timestamp = z.string().datetime({ offset: true });
const edition = z.object({
  date,
  generated_at: timestamp,
  boards: z.array(z.object({
    platform: z.string().min(1),
    platform_en: z.string().trim().min(1).optional(),
    items: z.array(z.object({
      rank: z.number().int().positive(),
      title: z.string().trim().min(1),
      title_en: z.string().trim().min(1),
      gloss: z.string().trim().min(1),
      url: z.string().url().regex(/^https?:\/\//i),
      source_fetched_at: timestamp.nullish().default(null),
      correction: z.object({ date, note: z.string().trim().min(1) }).optional().catch(undefined),
      story_url: z.string().optional().catch(undefined),
      heat: z.string().optional(),
    })).min(1),
  })).min(1),
});

const error = (text: string) => ({ isError: true as const, content: [{ type: "text" as const, text }] });

/** Only the requested date goes on the wire. Filter the public response locally. */
export async function publicBrief(requested: string | undefined, platform: string | undefined, limit: number) {
  if (requested !== undefined && !date.safeParse(requested).success) {
    return error("Provide a valid YYYY-MM-DD date or omit it for the latest public brief.");
  }
  const base = HOTLENS_FREE_BASE + "/brief";
  const url = requested ? base + "/" + requested : base;
  try {
    const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(8000), headers: { accept: "application/json" } });
    if (!res.ok) return error(`Public brief unavailable (HTTP ${res.status}) at ${url}.`);
    const parsed = edition.safeParse(await res.json());
    if (!parsed.success) return error("Invalid public brief at " + url);
    const day = parsed.data;
    if (requested && day.date !== requested) return error("Public brief date mismatch at " + url);
    const boards = day.boards.filter(b => !platform || b.platform === platform.toLowerCase());
    if (!boards.length) return error(`No matching platform in the ${day.date} public brief. Available: ${day.boards.map(b => b.platform).join(", ")}.`);
    // The limit spans all selected boards in edition order. A later board may get no rows.
    let remaining = limit;
    const coverage = boards.map(b => {
      const returned = Math.min(remaining, b.items.length);
      remaining -= returned;
      return { board: b.platform, available: b.items.length, returned };
    });
    const items = boards.flatMap((b, i) => b.items.slice(0, coverage[i].returned)
      .map(({ story_url, ...item }) => {
        const prefix = `https://hotlens.ai/?brief=${day.date}&board=${encodeURIComponent(b.platform)}&story=`;
        const valid = story_url?.startsWith(prefix) && /^[a-z0-9]+#story$/.test(story_url.slice(prefix.length));
        return { board: b.platform, platform_en: b.platform_en, ...item, ...(valid ? { story_url } : {}) };
      }));
    const payload = {
      source: "public_brief", source_url: base + "/" + day.date,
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
