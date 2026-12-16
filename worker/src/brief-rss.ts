interface Edition {
  date: string;
  generated_at: string;
  boards: Array<{
    platform: string;
    platform_en: string;
    items: Array<{ rank: number; title?: string; title_en: string; url: string }>;
  }>;
}

function escapeText(text: string): string {
  return text.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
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
    const preview = day.boards.map(board => {
      if (!board?.platform_en || typeof board.platform_en !== "string" || !Array.isArray(board.items)) return "";
      const story = board.items.find(item =>
        Number.isInteger(item?.rank) && item.rank > 0 && typeof item.title_en === "string" &&
        item.title_en.trim() && typeof item.url === "string" && /^https:\/\//i.test(item.url) && URL.canParse(item.url));
      if (!story) return "";
      headline ||= `${board.platform_en} #${story.rank} · ${story.title_en.trim()}`;
      const original = typeof story.title === "string" && story.title.trim()
        ? `<br>\n<span lang="zh-Hans">${escapeText(story.title.trim())}</span>` : "";
      return `<p>${escapeText(board.platform_en)} #${story.rank}: <a href="${escapeText(story.url)}">${escapeText(story.title_en)}</a>${original}</p>\n`;
    }).join("");
    if (!preview) return "";
    // Readers parse the XML description first and render its value as HTML.
    // Plain-text readers can truncate summaries before the last board.
    const description = "<p>AI-translated.</p>\n" + preview + `<p>Check the original sources. <a href="${link}">Read the full brief</a></p>`;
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
