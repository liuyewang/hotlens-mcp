import { renderFeed } from "../../worker/src/brief-rss.ts";

// Compare the deployed wire format with this checkout. A missing edition
// belongs in the availability report, not in the list of cached differences.
export async function auditFeeds(read, now = Date.now()) {
  const days = [], missing = [], errors = [];
  for (let age = 0; age < 7; age++) {
    const date = new Date(now + 8 * 3600000 - age * 86400000).toISOString().slice(0, 10);
    const response = await read("/brief/" + date);
    if (response.status === 404) {
      missing.push(date);
      continue;
    }
    if (response.status !== 200) throw Error(date + " HTTP " + response.status);
    const day = await response.json();
    if (day.date !== date || !day.boards?.length) throw Error("Invalid edition or date for " + date);
    days.push(day);
  }
  if (!days.length) throw Error("Empty week: no editions to compare");
  for (const path of ["/brief.xml", "/headlines.xml"]) {
    const expected = renderFeed(days, path === "/headlines.xml");
    if (!expected) throw Error(path + " has no usable previews");
    const response = await read(path);
    if (response.status !== 200 || !/^application\/rss\+xml(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
      errors.push(path + " expected RSS, got HTTP " + response.status + " " + response.headers.get("content-type"));
      continue;
    }
    const actual = await response.text();
    if (actual === expected) continue;
    // Full-body equality above decides the result. Extract items only to
    // locate a changed date in HotLens's own escaped RSS format.
    const parts = body => body.match(/<item>[\s\S]*?<\/item>/g) ?? [];
    const wanted = parts(expected), live = parts(actual);
    const dates = new Set([...wanted.filter(item => !live.includes(item)), ...live.filter(item => !wanted.includes(item))]
      .map(item => item.match(/<guid[^>]*>https:\/\/hotlens\.ai\/\?brief=(\d{4}-\d\d-\d\d)/)?.[1]).filter(Boolean));
    const max = response.headers.get("cache-control")?.match(/\bmax-age=(\d+)/i)?.[1];
    const age = response.headers.get("age");
    const ttl = max && /^\d+$/.test(age) ? "; cache time remaining ~" + Math.max(0, max - age) + "s" : "";
    errors.push(path + " differs: " + ([...dates].join(", ") || "feed structure or ordering") + ttl);
  }
  return { missing, errors };
}
