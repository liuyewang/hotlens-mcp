import { storyKey } from "./story-key.js?v=aacfd6a31197";

// Describe the URL shape only. Do not follow redirects or infer a post author.
export function platformLinkType(url) {
  const { hostname, pathname, searchParams } = new URL(url);
  if (hostname === "s.weibo.com" && pathname === "/weibo" && searchParams.get("q")) return "Search results";
  if (hostname === "www.baidu.com" && pathname === "/s" && searchParams.get("wd")) return "Search results";
  if (hostname === "www.zhihu.com" && /^\/question\/\d+\/?$/.test(pathname)) return "Question";
  if (hostname === "www.zhihu.com" && /^\/pin\/\d+\/?$/.test(pathname)) return "Post";
  if (hostname === "www.douyin.com" && /^\/hot\/\d+\/?$/.test(pathname)) return "Topic";
  if (hostname === "www.douyin.com" && /^\/video\/\d+\/?$/.test(pathname)) return "Video";
  if (hostname === "www.bilibili.com" && /^\/video\/(?:av\d+|BV\w+)\/?$/.test(pathname)) return "Video";
  if (hostname === "b23.tv" && /^\/[\w-]+\/?$/.test(pathname)) return "Short link";
  return "";
}

// Match the public API's uniqueness rule before handing a reader a permalink.
// Index the entire board, including entries hidden by the current query.
export function citationLinks(edition, board) {
  const { date } = edition;
  const platform = board.platform;
  const unique = /^[a-z0-9_-]{1,64}$/.test(platform) &&
    edition.boards.filter(b => b.platform === platform).length === 1;
  const counts = new Map();
  for (const row of board.items) {
    const key = storyKey(row);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const json = "https://api.hotlens.ai/brief/" + date;
  return item => {
    const key = storyKey(item);
    if (!unique || counts.get(key) !== 1) return { href: `/?brief=${date}#brief`, json };
    return {
      href: `/?brief=${date}&board=${platform}&story=${key}#story`,
      json: `${json}/${platform}/${key}`,
    };
  };
}

// An edition fallback must never be described as an individual record.
export function appendStoryRecord(parent, { href, json }, title) {
  if (!href.endsWith("#story")) return;
  const record = document.createElement("a");
  record.className = "story-json";
  record.href = json;
  record.type = "application/json";
  record.target = "_blank";
  record.rel = "noopener noreferrer";
  record.textContent = "Story JSON";
  record.setAttribute("aria-label", "Story JSON for " + title);
  parent.append(record);
}

const shiftDay = (day, offset) => new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0, 10);

function datesThrough(end) {
  return Array.from({ length: 7 }, (_, i) =>
    shiftDay(end, -i)
  ).filter(date => date >= "2026-12-02");
}

const fold = text => text.normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'").trim().replace(/\s+/g, " ");

// These spellings occur in English editions or reader questions. A general
// hyphen removal would also merge unrelated words such as re-sign and resign.
const compounds = ["micro-drama", "micro-dramas", "live-stream", "on-stage", "hand-made", "sign-up", "sign-ups"];

// Keep Chinese substring search even next to Latin abbreviations (国产AI工具).
// Test each occurrence so a partial hit in "retail" cannot hide a later "AI".
function termMatcher(term, quoted) {
  if (!quoted && !/^[a-z]{2}$/.test(term)) {
    // Chinese boards may insert a space before a sequel number. Retain
    // source spacing for display and quoted searches, and keep 3 apart from 30.
    const numbered = /^(\p{Script=Han}+)([0-9]+)$/u.exec(term);
    if (numbered) {
      const pattern = new RegExp(numbered[1] + " ?" + numbered[2] + "(?![0-9])", "u");
      return text => pattern.test(text);
    }
    const spelling = term.replace(/‐/g, "-");
    const compound = compounds.find(word => word === spelling || word.replace("-", "") === spelling);
    if (!compound) return text => text.includes(term);
    const suffix = compound === "live-stream" ? "(?:s|ers?|ing|ed)?" : "s?";
    const pattern = new RegExp("\\b" + compound.replace("-", "[-‐ ]?") + suffix + "\\b");
    return text => text.includes(term) || pattern.test(text);
  }
  const word = /[\p{Script=Latin}\p{Number}\p{Mark}_]/u;
  const left = word.test(term[0]), right = word.test(term.at(-1));
  return text => {
    for (let i = text.indexOf(term); i !== -1; i = text.indexOf(term, i + 1)) {
      if (left && i && word.test(text[i - 1])) continue;
      if (right && word.test(text[i + term.length] || "")) continue;
      return true;
    }
    return false;
  };
}

// Only dates go over the network. Retain each ranking even when the same
// source appeared in several editions. A failed request can be retried.
export function createSearch(view, load) {
  const cache = new Map([[view.date, view.missing ? null : view]]);
  return async (query, end = view.date) => {
    const days = datesThrough(end);
    const groups = [[]];
    for (const token of query.normalize("NFKC").replace(/[“”]/g, '"').matchAll(/"([^"]*)"|[^"\s]+/g)) {
      if (token[0] === "OR") {
        if (groups.at(-1).length) groups.push([]);
        continue;
      }
      const term = fold(token[1] ?? token[0]);
      if (term) groups.at(-1).push(termMatcher(term, token[1] !== undefined));
    }
    if (!groups.at(-1).length) groups.pop();
    if (!groups.length) return { results: [], missing: [], failed: [] };
    await Promise.all(days.map(async date => {
      if (cache.has(date)) return;
      try {
        const edition = await load(date);
        if (edition.boards.length) cache.set(date, edition);
      } catch (error) {
        if (error?.status === 404) cache.set(date, null);
      }
    }));
    const results = [], missing = [], failed = [];
    // Index every loaded observation. A different translation in another
    // edition may not match this query even when the original is identical.
    const captures = new Map();
    for (const date of days) {
      const edition = cache.get(date);
      if (!edition) {
        (edition === null ? missing : failed).push(date);
        continue;
      }
      for (const board of edition.boards) {
        let links;
        for (const item of board.items) {
          const { original: raw, url, rank, captured } = item;
          let dates;
          if (board.platform && raw && url && captured && Number.isInteger(rank) && rank > 0) {
            const key = JSON.stringify([board.platform, raw, url, rank, captured]);
            if (!captures.has(key)) captures.set(key, new Set());
            dates = captures.get(key);
            dates.add(date);
          }
          const title = fold(item.title), original = fold(item.original || ""), gloss = fold(item.gloss);
          const inTitle = matches => matches(title) || matches(original);
          const showGloss = !groups.some(terms => terms.every(inTitle));
          if (showGloss && !groups.some(terms => terms.every(matches => inTitle(matches) || matches(gloss)))) continue;
          links ??= citationLinks(edition, board);
          results.push({ date, label: board.label, item, ...links(item), showGloss, dates });
        }
      }
    }
    return { results, missing, failed };
  };
}

export function mountSearch(view, load, beijingTime, clipboard) {
  const toggle = document.querySelector("#search-toggle");
  if (!toggle || view.date < "2026-12-02" || (!view.missing && !view.boards.length)) return;
  const panel = document.querySelector("#brief-search");
  const field = panel.querySelector("input");
  const submit = panel.querySelector("button");
  const status = panel.querySelector('[role="status"]');
  const list = panel.querySelector("ol");
  const weeks = panel.querySelector("#search-weeks");
  const older = panel.querySelector("#search-older");
  const newer = panel.querySelector("#search-newer");
  let end = view.date;
  const hasEarlier = datesThrough(view.date).at(-1) !== "2026-12-02";
  let days;
  const range = document.createElement("span");
  function updateRange() {
    days = datesThrough(end);
    range.textContent = days.length === 1 ? end : `${days.at(-1)} to ${end}`;
    range.setAttribute("aria-live", "polite");
    older.disabled = submit.disabled || days.at(-1) === "2026-12-02";
    newer.disabled = submit.disabled || end === view.date;
  }
  function move(offset) {
    end = shiftDay(end, offset);
    return run();
  }
  older.onclick = () => move(-7);
  newer.onclick = () => move(7);
  weeks.hidden = true;
  panel.querySelector("label").replaceChildren("Search editions ", range);
  const search = createSearch(view, load);
  list.replaceChildren();
  status.textContent = "";
  submit.disabled = false;
  updateRange();
  let revision = 0;
  toggle.hidden = false;
  // The reader's edition may differ from the result being reported.
  const correction = document.querySelector("#brief-correction");
  const datedDraft = correction?.href;
  function show(open) {
    if (datedDraft) {
      const draft = new URL(datedDraft);
      if (open) draft.searchParams.delete("title");
      correction.href = draft.href;
    }
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    (open ? field : toggle).focus();
  }
  toggle.onclick = () => show(panel.hidden);
  field.oninput = () => {
    revision++;
    weeks.hidden = true;
    list.replaceChildren();
    status.textContent = "";
  };
  panel.onkeydown = event => {
    if (event.key === "Escape") show(false);
    if (event.key === "Enter" && event.target === field && !event.isComposing) submit.click();
  };
  async function run() {
    const current = revision;
    const query = field.value.trim();
    list.replaceChildren();
    if (!query) {
      status.textContent = "Enter an English or Chinese phrase.";
      field.focus();
      return;
    }
    submit.disabled = true;
    updateRange();
    status.textContent = "Searching available editions…";
    const { results, missing, failed } = await search(query, end);
    if (submit.onclick !== run) return;
    submit.disabled = false;
    updateRange();
    if (current !== revision || field.value.trim() !== query) return;
    weeks.hidden = !hasEarlier;
    const count = days.length - missing.length - failed.length;
    const shared = new Set(results.map(row => row.dates).filter(dates => dates?.size > 1)).size;
    status.textContent = [
      count ? `${results.length} ${results.length === 1 ? "match" : "matches"}. ${count} edition${count === 1 ? "" : "s"} searched.` : "No editions could be searched.",
      shared ? `${shared} ${shared === 1 ? "ranking appears" : "rankings appear"} in multiple editions from the same capture.` : "",
      missing.length ? "No edition on " + missing.join(", ") + "." : "",
      failed.length ? "Could not load " + failed.join(", ") + ". Search again to retry." : "",
    ].filter(Boolean).join(" ");
    for (const { date, label, item, href, json, showGloss, dates } of results) {
      const row = document.createElement("li");
      const link = document.createElement("a");
      link.href = href;
      const source = document.createElement("small");
      source.textContent = [date, label, item.rank && "#" + item.rank, platformLinkType(item.url)].filter(Boolean).join(" · ");
      const title = document.createElement("strong");
      title.textContent = item.title;
      link.append(source, title);
      if (item.original) {
        const original = document.createElement("span");
        original.lang = "zh-Hans";
        original.textContent = item.original;
        link.append(original);
      }
      if (showGloss) {
        const context = document.createElement("span");
        context.textContent = item.gloss;
        link.append(context);
      }
      if (item.revision) {
        const note = document.createElement("span");
        note.textContent = item.revision;
        link.append(note);
      }
      const capture = document.createElement("small");
      capture.textContent = "Capture time unknown";
      if (item.captured) {
        // Older cached readers can still import the unversioned module without a formatter.
        capture.textContent = "Captured " + (beijingTime
          ? beijingTime.format(new Date(item.captured)) + " Beijing" : item.captured);
      }
      if (dates?.size > 1) {
        capture.textContent += " · Same capture as " + [...dates].filter(other => other !== date).join(", ");
      }
      const footer = document.createElement("div");
      const copy = document.createElement("button");
      copy.type = "button";
      copy.textContent = "Copy citation";
      copy.setAttribute("aria-label", "Copy citation for " + item.title + " · " + source.textContent);
      copy.setAttribute("aria-live", "polite");
      footer.append(capture);
      appendStoryRecord(footer, { href, json }, item.title);
      footer.append(copy);
      row.append(link, footer);
      let manual;
      copy.onclick = async () => {
        const text = [
          ["HotLens", "Edition " + source.textContent, capture.textContent].join(" · "),
          [item.original, "“" + item.title + "” (AI translation)"].filter(Boolean).join(" · "),
          item.revision,
          "Source: " + item.url,
          json,
          "https://hotlens.ai" + href,
        ].filter(Boolean).join("\n");
        try {
          await (clipboard ?? navigator.clipboard).writeText(text);
          if (manual) manual.hidden = true;
          copy.textContent = "Copied";
          setTimeout(() => { copy.textContent = "Copy citation"; }, 2000);
        } catch {
          if (current !== revision || submit.onclick !== run || panel.hidden) return;
          if (!manual) {
            manual = document.createElement("textarea");
            manual.readOnly = true;
            manual.rows = 5;
            manual.setAttribute("aria-label", "Citation to copy manually");
            row.append(manual);
          }
          copy.textContent = "Copy manually below";
          manual.value = text;
          manual.hidden = false;
          manual.focus?.();
          manual.select();
        }
      };
      list.append(row);
    }
    list.scrollTop = 0;
  }
  submit.onclick = run;
}
