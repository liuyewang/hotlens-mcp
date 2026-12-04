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
