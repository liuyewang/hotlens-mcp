import targets from "../../ops/ego/rebang-targets.json" with { type: "json" };
import { mergePublishedShard, updateCurrent, type SnapshotBucket } from "./source-current-merge";

export interface BrowserRun {
  quickAction(action: "scrape", options: object): Promise<Response>;
}
type Target = typeof targets[number];
type Element = { text: string; attributes?: { name: string; value: string }[]; left?: number; width?: number };
type Group = { results: Element[] };

// UTC. One browser per invocation. 00/12 paid collection and 15 stats are reserved.
const slots: Record<string, number[]> = {
  pdd: [1, 7, 13, 19],
  xiaohongshu: [2, 8, 14, 20],
  wechat: [3, 9, 16, 21],
};
export function browserTarget(time: number) {
  const date = new Date(time);
  if (date.getUTCMinutes() !== 0) return;
  return targets.find(t => slots[t.key]?.includes(date.getUTCHours()));
}

const hosts: Record<string, string> = {
  pdd: "mobile.yangkeduo.com", xiaohongshu: "www.xiaohongshu.com", wechat: "mp.weixin.qq.com",
};
const clean = (value = "") => value.replace(/\s+/g, " ").trim();
const attr = (el: Element, key: string) => el.attributes?.find(a => a.name === key)?.value;

class BoardFailure extends Error {}

// Product names may coincide. Tracking parameters must not distinguish the same goods.
export function pddGoodsId(url: URL) {
  const ids = url.searchParams.getAll("goods_id");
  return url.origin === "https://" + hosts.pdd && url.pathname === "/duo_coupon_landing.html" &&
    ids.length === 1 && /^[1-9][0-9]*$/.test(ids[0]) ? ids[0] : undefined;
}

export function parseBoard(target: Target, groups: Group[]) {
  const [cards, headers, table, titles] = groups.map(group => group.results);
  let links = titles;
  if (!cards.length) {
    // The spreadsheet view can show several lists from the same platform.
    const matches = headers.filter(h => clean(h.text) === target.heading);
    if (matches.length !== 1) throw new BoardFailure("heading");
    const { left, width } = matches[0];
    links = table.filter(link => {
      const center = link.left! + link.width! / 2;
      return center >= left! && center < left! + width!;
    });
  } else if (cards.length !== titles.length) throw new BoardFailure("card_mismatch");
  if (links.length !== 20) throw new BoardFailure("incomplete");
  const seen = new Set<string>();
  const identities = new Set<string>();
  return links.map((link, index) => {
    const url = new URL(attr(link, "href") ?? "");
    const title = clean(attr(link, "title") || attr(link, "aria-label") || link.text);
    if (seen.has(url.href)) throw new BoardFailure("duplicate_url");
    if (!title || url.origin !== "https://" + hosts[target.key] || url.username || url.password ||
        url.pathname === "/") throw new BoardFailure("bad_entry");
    const identity = target.key === "pdd" ? pddGoodsId(url) : title;
    if (!identity) throw new BoardFailure("bad_goods_id");
    if (identities.has(identity)) throw new BoardFailure(target.key === "pdd" ? "duplicate_goods_id" : "duplicate_title");
    identities.add(identity);
    seen.add(url.href);
    const lines = (cards[index]?.text ?? "").split("\n").map(clean).filter(Boolean);
    const text = lines.join(" ");
    let extra = "", description = "";
    let interactions: Record<string, string> | undefined;
    if (target.key === "pdd") {
      const price = text.match(/券后\s*¥\s*([\d.]+)/)?.[1];
      const sales = text.match(/销量\s*([\d.]+万?\+?)/)?.[1];
      if (price) extra = "券后¥" + price + (sales ? " · 销量" + sales : "");
    } else if (target.key === "wechat" && lines.length >= 3 && lines[0] === title) {
      extra = lines.slice(-2).join(" · ");
      description = lines.slice(1, -2).join(" ").slice(0, 140);
    } else if (target.key === "xiaohongshu") {
      const [day, ...values] = lines.slice(-5);
      if (/^\d{2}-\d{2}$/.test(day) && values.length === 4 && values.every(n => /^\d+(?:\.\d+)?万?$/.test(n))) {
        const [views, likes, comments, saves] = values;
        interactions = { views, likes, comments, saves };
        extra = views;
      }
    }
    return { rank: index + 1, title, url: url.href, extra, description, ...(interactions ? { interactions } : {}) };
  });
}

const create = { onlyIf: { etagDoesNotMatch: "*" }, httpMetadata: { contentType: "application/json" } };

export async function collectBrowserBoard(target: Target, now: number, bucket: SnapshotBucket, browser: BrowserRun) {
  const scheduled = new Date(now).toISOString();
  const run_id = "browser-" + scheduled.slice(0, 13) + "-" + target.key;
  const prefix = "v2/browser/" + run_id;
  if (!await bucket.put(prefix + "/attempt.json", JSON.stringify({ scheduled }), create)) return;
  // Never store raw provider errors, HTML, target URLs or request headers.
  const diagnostics: { stage: string; status?: number; counts?: number[]; browser_ms?: number; provider_code?: number } = {stage:"transport"};
  try {
    const host = target.domain;
    const response = await browser.quickAction("scrape", {
      url: target.url,
      gotoOptions: { waitUntil: "domcontentloaded", timeout: 18000 },
      waitForSelector: {
        // Header rows may be in a separate thead. Count actual linked rows.
        selector: `article:nth-of-type(20) a[href*="${host}"], table tr:nth-child(20 of tr:has(a[data-item-hover-link][href*="${host}"]))`,
        timeout: 22000,
      },
      rejectResourceTypes: ["image", "media", "font"],
      elements: ["article", "table tr:nth-of-type(2) > *", `table a[data-item-hover-link][href*="${host}"]`,
        "article a[data-item-title-link]"].map(selector => ({ selector })),
    });
    diagnostics.status = response.status;
    const elapsed = Number(response.headers.get("x-browser-ms-used"));
    if (Number.isFinite(elapsed) && elapsed > 0) diagnostics.browser_ms = elapsed;
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { errors?: { code?: number }[] } | null;
      const code = body?.errors?.[0]?.code;
      if (Number.isSafeInteger(code)) diagnostics.provider_code = code;
      throw new BoardFailure(response.status === 429 ? "rate_limit" : "http");
    }
    diagnostics.stage = "decode";
    const data = await response.json() as { success: boolean; result: Group[] } | Group[];
    if (!Array.isArray(data) && !data.success) throw new BoardFailure("provider");
    const sections = Array.isArray(data) ? data : data.result;
    diagnostics.counts = sections.slice(0, 4).map(g => g.results.length);
    diagnostics.stage = "parse";
    const items = parseBoard(target, sections);
    const timestamp = new Date().toISOString();
    const { hashid, name, display, domain, group, groups } = target;
    const board = { hashid, name, display, domain, group, groups, items,
      source_fetched_at: timestamp, last_success_at: timestamp, last_attempt_at: timestamp,
      degraded: false, stale: false };
    const snapshot = {
      schema_version: "2.0", category: "rebang", run_id, generated_at: timestamp,
      counts: { attempted: 1, succeeded: 1, served: 1, degraded: 0 }, boards: [board],
    };
    diagnostics.stage = "archive";
    if (!await bucket.put("v2/snapshots/rebang/" + run_id + ".json", JSON.stringify(snapshot), create)) {
      throw new Error("Duplicate browser snapshot");
    }
    diagnostics.stage = "publish";
    await updateCurrent(bucket, "v2/sources/rebang/current.json", current => mergePublishedShard(current, snapshot));
    diagnostics.stage = "receipt";
    await bucket.put(prefix + "/completed.json", JSON.stringify({
      run_id, hashid, timestamp, count: items.length, browser_ms: response.headers.get("x-browser-ms-used"),
    }), create);
  } catch (error) {
    const reason = error instanceof BoardFailure ? error.message : diagnostics.stage;
    const failure = {run_id, hashid:target.hashid, finished_at:new Date().toISOString(), reason, ...diagnostics};
    await bucket.put(prefix + "/failed.json", JSON.stringify(failure), create);
    throw new Error("Browser board failed: " + reason);
  }
}
