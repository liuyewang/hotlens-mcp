function arraysAfterItems(text) {
  const arrays = [];
  let marker = text.indexOf('"items":[');
  while (marker >= 0) {
    const start = text.indexOf("[", marker);
    let depth = 0, inString = false, escaped = false;
    let end = -1;
    for (let i = start; i < text.length; i += 1) {
      const char = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === "[") depth += 1;
      else if (char === "]" && --depth === 0) {
        arrays.push(text.slice(start, i + 1));
        end = i;
        break;
      }
    }
    marker = end >= 0 ? text.indexOf('"items":[', end + 1) : -1;
  }
  return arrays;
}

export function extractXhsItems(html) {
  if (typeof html !== "string") return [];
  const found = [];
  for (const match of html.matchAll(/self\.__next_f\.push\(\[1,("(?:\\.|[^"\\])*")\]\)<\/script>/g)) {
    let decoded;
    try { decoded = JSON.parse(match[1]); } catch { continue; }
    for (const arrayText of arraysAfterItems(decoded)) {
      try {
        const items = JSON.parse(arrayText);
        if (Array.isArray(items) && items.every((item) => item?.itemKey && item?.href)) found.push(...items);
      } catch { /* unrelated or incomplete RSC chunk */ }
    }
  }
  return found;
}

export function resolveXhsImageUrl(imageSrc, baseUrl) {
  if (typeof imageSrc !== "string" || !imageSrc.trim()) return undefined;
  try {
    const url = new URL(imageSrc.trim(), baseUrl);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

const clean = (value) => typeof value === "string" ? value.trim() : "";

export function parseDurationSeconds(value) {
  const text = clean(value);
  const parts = text.split(":");
  if (![2, 3].includes(parts.length) || parts.some((part) => !/^\d+$/.test(part))) return undefined;
  const numbers = parts.map(Number);
  const seconds = numbers.at(-1), minutes = numbers.at(-2);
  if (seconds >= 60 || (parts.length === 3 && minutes >= 60)) return undefined;
  const total = parts.length === 2 ? minutes * 60 + seconds : numbers[0] * 3600 + minutes * 60 + seconds;
  return Number.isSafeInteger(total) && total > 0 ? total : undefined;
}

export function mapXhsItem(raw, { imageBase = "" } = {}) {
  const counts = raw?.extraInfo?.icon_counts ?? {};
  const entries = [["views", counts.view], ["likes", counts.like], ["comments", counts.comment], ["saves", counts.star]]
    .map(([key, value]) => [key, clean(value)]).filter(([, value]) => value);
  const timestamp = Number(raw?.extraInfo?.publish_timestamp);
  const date = Number.isFinite(timestamp) && timestamp > 0 ? new Date(timestamp * 1000) : null;
  const overlay = raw?.extraInfo?.image_overlays?.find((item) => item?.position === "bottom_right") ?? raw?.extraInfo?.image_overlays?.[0];
  const duration = raw?.isVideo === true ? parseDurationSeconds(overlay?.text) : undefined;
  const thumbnail = imageBase ? resolveXhsImageUrl(raw?.imageSrc, imageBase) : undefined;
  const description = clean(raw?.desc);
  return {
    ...(description ? { description } : {}),
    ...(date && Number.isFinite(date.getTime()) ? { published_at: date.toISOString() } : {}),
    ...(duration ? { duration_sec: duration } : {}),
    ...(entries.length ? { interactions: Object.fromEntries(entries) } : {}),
    ...(thumbnail ? { thumbnail } : {}),
  };
}
