import { publicCorrection } from "./brief-metadata";

interface Edition {
  date: string;
  generated_at: string;
  boards: Array<{
    platform: string;
    platform_en: string;
    items: Array<{ rank: number; title?: string; title_en: string; url: string;
      source_fetched_at?: string | null; correction?: { date: string; note: string } }>;
  }>;
}

function escapeText(text: string): string {
  return text.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function captureLabel(stamp: string | null | undefined, generated: string): string {
  const unknown = "Capture time unknown";
  if (typeof stamp !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(stamp)) return unknown;
  const day = stamp.slice(0, 10);
  const captured = Date.parse(stamp);
  return Number.isFinite(captured) && new Date(day).toISOString().startsWith(day) && captured <= Date.parse(generated)
    ? "Captured " + new Date(captured).toISOString() : unknown;
}

export function renderFeed(editions: Edition[], splitBoards = false): string | null {
  const entries = splitBoards ? editions.flatMap(day => {
    const seen = new Set<string>();
    return (Array.isArray(day.boards) ? day.boards : []).flatMap(board => {
      const id = board?.platform;
      if (!id || !/^[a-z0-9_-]+$/i.test(id) || seen.has(id)) return [];
      seen.add(id);
      return [{ ...day, boards: [board] }];
    });
  }) : editions;
  const items = entries.map(day => {
    if (!Number.isFinite(Date.parse(day.generated_at)) || !Array.isArray(day.boards)) return "";
    const boardQuery = splitBoards ? "&board=" + day.boards[0].platform : "";
    const link = escapeText("https://hotlens.ai/?brief=" + day.date + boardQuery + "#brief");
    let headline = "";
    const corrections: string[] = [];
    const captures: string[] = [];
    const preview = day.boards.map(board => {
      if (!board?.platform_en || typeof board.platform_en !== "string" || !Array.isArray(board.items)) return "";
      const story = board.items.find(item =>
        Number.isInteger(item?.rank) && item.rank > 0 && typeof item.title_en === "string" &&
        item.title_en.trim() && typeof item.url === "string" && /^https:\/\//i.test(item.url) && URL.canParse(item.url));
      if (!story) return "";
      for (const item of board.items) {
        if (!Number.isInteger(item?.rank) || item.rank < 1) continue;
        const { correction } = publicCorrection(day.date, item.correction);
        if (correction) {
          const label = `Correction ${correction.date} · ${board.platform_en} #${item.rank}`;
          corrections.push(`<p><strong>${escapeText(label)}</strong> — ${escapeText(correction.note)}</p>\n`);
        }
      }
      headline ||= `${board.platform_en} #${story.rank} · ${story.title_en.trim()}`;
      const original = typeof story.title === "string" && story.title.trim()
        ? `<br>\n<span lang="zh-Hans">${escapeText(story.title.trim())}</span>` : "";
      const label = escapeText(board.platform_en) + " #" + story.rank;
      const captured = captureLabel(story.source_fetched_at, day.generated_at);
      captures.push(splitBoards ? captured : label + " · " + captured);
      return `<p>${label}: <a href="${escapeText(story.url)}">${escapeText(story.title_en)}</a>${original}</p>\n`;
    }).join("");
    if (!preview) return "";
    // Readers parse the XML description first and render its value as HTML.
    // Plain-text readers can truncate summaries before the last board.
    const edition = "https://api.hotlens.ai/brief/" + encodeURIComponent(day.date);
    const editionLink = `<a href="${edition}">${splitBoards ? edition : "Edition JSON"}</a>`;
    const capture = `<p>${captures.join("<br>\n")}</p>\n`;
    const notice = corrections.length ? `Board corrections: ${corrections.length} · ` : "";
    // Keep a dated address when RSS clients strip anchors. Preserve the daily
    // feed's preview space for the other boards.
    const intro = splitBoards ? capture + `<p>${notice}${editionLink}</p>\n` : "";
    const description = "<p>AI-translated.</p>\n" + intro + preview + corrections.join("") +
      (splitBoards ? "" : capture) +
      `<p>Check the original sources. <a href="${link}">Read the full brief</a>${splitBoards ? "" : " · " + editionLink}</p>`;
    return `<item>
<title>${escapeText(headline)} · ${day.date}</title>
<link>${link}</link>
<guid isPermaLink="true">${link}</guid>
<pubDate>${new Date(day.generated_at).toUTCString()}</pubDate>
<description>${escapeText(description)}</description>
</item>`;
  });
  if (!items.some(Boolean)) return null;
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>HotLens · ${splitBoards ? "China headlines by board" : "China trends in English"}</title>
<link>https://hotlens.ai/#brief</link>
<atom:link href="https://api.hotlens.ai/${splitBoards ? "headlines" : "brief"}.xml" rel="self" type="application/rss+xml"/>
<language>en</language>
<description>One English headline per covered board, with original wording when available and links to the sources and the full daily brief.</description>
${items.join("\n")}
</channel></rss>`;
}
