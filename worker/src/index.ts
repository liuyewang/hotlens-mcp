/**
 * api.hotlens.ai
 *
 * 1. Public reads are served from the 34-board registry and R2 current
 *    snapshots. Legacy KV shards are a migration fallback, not a second writer.
 * 2. Snapshot ingest and webhook writes are independently authenticated and
 *    persisted to R2 before success is acknowledged. No route proxies caller
 *    traffic to the paid upstream API.
 * 3. The English daily brief remains in its existing KV key until its own
 *    migration; it is derived data and never supplies collection timestamps.
 */

import { storyKey } from "../../site/js/story-key.js";
import { publicCorrection } from "./brief-metadata";
import { renderFeed } from "./brief-rss";
import { BOARD_REGISTRY, REGISTRY_BY_ID } from "./registry";
import { browserTarget, collectBrowserBoard, type BrowserRun } from "./browser-boards";
import { reserveSlot, routeTaskRequest, schedulerTasks, type TaskNamespace } from "./task-binding";
import { deriveRunSlot, dispatchScheduled, liveUpstreamFetch } from "./tasks-dispatcher";
import { mergePublishedShard, updateCurrent, type MergeBoard, type MergeCurrentPayload, type SnapshotBucket } from "./source-current-merge";
export { HotlensTaskDO } from "./task-binding";

declare global {
  interface CacheStorage {
    /** Cloudflare's per-datacenter cache, absent from the standard WebWorker type. */
    default: Cache;
  }
}

/**
 * The free tier serves a snapshot, so nothing here is a cache TTL.
 *
 * These used to be edge-cache windows on a live fetch. With the fetch path gone
 * they only describe how long a response may be reused downstream, which is a
 * freshness hint, not a spend control.
 */
const SNAPSHOT_HTTP_TTL = 300;

const CATEGORY_LABELS: Record<string, { en: string; zh: string }> = {
  // `general` exists for boards whose content is genuinely mixed: WeChat
  // official accounts, Weibo hot search. Forcing those into one vertical was
  // the old compromise; now they carry `general` as their primary and list the
  // concrete verticals as extra tags.
  general: { en: "General and mixed", zh: "综合" },
  news: { en: "News and current affairs", zh: "综合新闻" },
  tech: { en: "Technology", zh: "科技" },
  finance: { en: "Finance and markets", zh: "财经" },
  shopping: { en: "E-commerce and deals", zh: "购物" },
  developer: { en: "Developer and open source", zh: "开发者" },
  community: { en: "Forums and communities", zh: "社区" },
  entertainment: { en: "Entertainment and video", zh: "娱乐" },
  // `ent` is what the watchlist stores; `entertainment` is what the old shard
  // names used. Both must resolve to a label or the group renders as "ent".
  ent: { en: "Entertainment and video", zh: "娱乐" },
  // Official statistics are not market news: a reader looking for what the
  // National Bureau publishes should not have to sift through stock commentary,
  // and a reader watching markets should not get press releases.
  government: { en: "Government and official data", zh: "政府与官方数据" },
  // Newspaper front pages. Not rankings — no rank, no heat score, just the
  // day's edition laid out. Kept because "what is on tomorrow's front page"
  // answers a different question than "what is trending".
  newspaper: { en: "Newspapers", zh: "报纸" },
};

interface R2BucketLike extends SnapshotBucket {
  delete(key: string): Promise<unknown>;
  list(options: { prefix: string; cursor?: string; limit?: number }): Promise<{
    objects: Array<{ key: string; uploaded: Date | string }>;
    truncated: boolean;
    cursor?: string;
  }>;
}

interface Env {
  BROWSER?: BrowserRun;
  PAYMENT_AUDIT?: { run(): Promise<boolean> };
  BRIEFS?: {
    get(key: string, type: "json"): Promise<unknown>;
    get(key: string, type: "text"): Promise<string | null>;
    put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  };
  SNAPSHOTS?: R2BucketLike;
  /** Independent operator credential; never reuse the upstream provider key. */
  HOTLENS_PURGE_SECRET?: string;
  HOTLENS_WEBHOOK_SECRET?: string;
  /** High-entropy callback URL key for providers that cannot send HMAC headers. */
  HOTLENS_WEBHOOK_URL_SECRET?: string;
  HOTLENS_INGEST_SECRET?: string;
  /**
   * One datapoint per webhook delivery. Billed 1u upstream, so this doubling
   * as a spend ledger is the point — the number of rows *is* the bill.
   */
  WH_METRICS?: {
    writeDataPoint(p: { blobs?: string[]; doubles?: number[]; indexes?: string[] }): void;
  };
  /** Upstream tophub API key; sent raw (no Bearer) on cloud cron fetches. */
  TOPHUB_KEY?: string;
  HOTLENS_EVENING_SCOPE?: "brief";
  HOTLENS_REBANG_MODE?: "cloud";
  /** Task coordination Durable Object binding (Task 2/4). */
  TASK_DO?: TaskNamespace;
  HOTLENS_POLL_SECRET?: string;
}


const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "Authorization, Content-Type",
  "access-control-max-age": "86400",
};

function json(payload: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...CORS, ...extra },
  });
}

function todayShanghai(): string {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function daysAgoShanghai(n: number): string {
  return new Date(Date.now() - n * 86400 * 1000 + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

async function latestBrief(env: Env, maxAgeDays = 4): Promise<{ day: BriefDay; age: number } | null> {
  for (let age = 0; age < maxAgeDays; age += 1) {
    const day = await loadBrief(env, daysAgoShanghai(age));
    if (day) return { day, age };
  }
  return null;
}

/**
 * The cache key must include the caller's key, not just the URL. Without it one
 * caller with a valid key fills the cache and every later caller reads it
 * without ever presenting one. The fingerprint goes in the path, never a
 * fragment: Request serialisation drops fragments, which silently collapses
 * every caller onto one entry.
 */
async function cacheKeyFor(url: string, authorization: string): Promise<Request> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(authorization));
  const fingerprint = [...new Uint8Array(digest)]
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return new Request(`https://cache.hotlens.internal/${fingerprint}?u=${encodeURIComponent(url)}`, {
    method: "GET",
  });
}

interface BriefBoard {
  platform: string;
  platform_en: string;
  items: Array<{ rank: number; title: string; source_fetched_at?: string | null; title_en: string; gloss: string; url: string; heat?: string; correction?: { date: string; note: string } }>;
}

interface BriefDay {
  date: string;
  generated_at: string;
  model: string;
  boards: BriefBoard[];
}

// Only an absent key is a publication gap. A failed read must never authorize
// fallback to yesterday or allow a partial feed into the shared cache.
async function readStoredBrief(env: Env, date: string): Promise<BriefDay | null> {
  if (!env.BRIEFS) throw new Error("Brief storage unavailable");
  return await env.BRIEFS.get(`brief:${date}`, "json") as BriefDay | null;
}

async function loadBrief(env: Env, date: string): Promise<BriefDay | null> {
  const day = await readStoredBrief(env, date);
  if (day && day.date !== date) throw new Error("Brief date mismatch");
  return day;
}

function briefUnavailable(request: Request): Response {
  const response = json({ error: true, status: 503, msg: "Cannot verify the brief right now. Retry later." },
    503, { "cache-control": "no-store" });
  return request.method === "HEAD" ? new Response(null, response) : response;
}

const FEED_CACHE_CONTROL = "public, max-age=900";

async function serveFeed(request: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
  // The feed has no per-user state. Ignore query strings and credentials in its cache key.
  const splitBoards = new URL(request.url).pathname === "/headlines.xml";
  const key = new Request("https://api.hotlens.ai/" + (splitBoards
    ? "headlines.xml?format=bilingual-v4" : "brief.xml?format=bilingual-v3"));
  const cache = globalThis.caches?.default;
  let response = await cache?.match(key).catch(() => undefined);
  if (!response) {
    const dates = Array.from({ length: 7 }, (_, age) => daysAgoShanghai(age));
    const days = await Promise.all(dates.map(async date => {
      const day = await readStoredBrief(env, date);
      return day?.date === date ? day : null;
    }));
    const body = renderFeed(days.filter((day): day is BriefDay => day !== null), splitBoards);
    if (!body) return briefUnavailable(request);
    response = new Response(body, { headers: {
      ...CORS,
      "content-type": "application/rss+xml; charset=utf-8",
      "cache-control": FEED_CACHE_CONTROL,
      "x-content-type-options": "nosniff",
      etag: `W/"${await sha256Hex(body)}"`,
    } });
    if (cache) ctx.waitUntil(cache.put(key, response.clone()).catch(() => undefined));
  }
  // Cache hits can inherit the zone browser TTL. Restore the feed policy
  // for GET, HEAD and revalidation without resetting the cached response age.
  const headers = new Headers(response.headers);
  headers.set("cache-control", FEED_CACHE_CONTROL);
  const tag = headers.get("etag");
  const validators = request.headers.get("if-none-match")?.split(",").map(s => s.trim().replace(/^W\//, ""));
  if (tag && (validators?.includes("*") || validators?.includes(tag.replace(/^W\//, "")))) {
    headers.delete("content-length");
    return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === "HEAD" ? null : response.body, { headers });
}

function briefStoryKey(item: BriefBoard["items"][number]): string {
  return storyKey({
    rank: item.rank,
    original: item.title?.trim().replace(/\s+/g, " ") || undefined,
    url: item.url.trim(),
  });
}

function publicItems(day: BriefDay, board: BriefBoard) {
  const { date } = day;
  const linkable = /^[a-z0-9_-]{1,64}$/.test(board.platform) &&
    day.boards.filter(b => b.platform === board.platform).length === 1;
  const keys = board.items.map(briefStoryKey);
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  const base = `https://hotlens.ai/?brief=${date}&board=${encodeURIComponent(board.platform)}&story=`;
  return board.items.map((item, i) => ({
    rank: item.rank,
    title: item.title,
    source_fetched_at: item.source_fetched_at ?? null,
    title_en: item.title_en,
    gloss: item.gloss,
    ...publicCorrection(date, item.correction),
    url: item.url,
    ...(linkable && counts.get(keys[i]) === 1 ? {
      story_url: base + keys[i] + "#story",
      story_json_url: `https://api.hotlens.ai/brief/${date}/${board.platform}/${keys[i]}`,
    } : {}),
    ...(item.heat ? { heat: item.heat } : {}),
  }));
}

function publicBrief(day: BriefDay, extra: Record<string, unknown> = {}, limit?: number): Response {
  return json(
    {
      date: day.date,
      generated_at: day.generated_at,
      model: day.model,
      note: "English reading of the day's boards. Free, no key.",
      ...extra,
      boards: day.boards.map((board) => ({
        platform: board.platform,
        platform_en: board.platform_en,
        items: publicItems(day, board).slice(0, limit),
      })),
    },
    200,
    { "cache-control": "public, max-age=1800" },
  );
}

async function serveBrief(pathname: string, env: Env): Promise<Response> {
  const compact = /^\/brief\/latest\/([a-z0-9_-]{1,64})$/.exec(pathname);
  if (pathname === "/brief" || compact) {
    const found = await latestBrief(env);
    if (!found) {
      return json(
        { error: true, status: 404, msg: "No brief yet. The first one is written shortly after 09:10 China time." },
        404,
      );
    }
    const age = found.age > 0 ? { age_days: found.age } : {};
    if (!compact) return publicBrief(found.day, age);
    const boards = found.day.boards.filter(b => b.platform === compact[1]);
    if (boards.length !== 1 || !boards[0].items.length) {
      return json({error:true, status:404, msg:"No unique populated board in the latest edition."}, 404);
    }
    // Generate links against the complete board before clipping the response.
    return publicBrief({ ...found.day, boards }, { ...age, scope:"preview" }, 5);
  }

  const requested = pathname.slice("/brief/".length);
  const story = /^(\d{4}-\d{2}-\d{2})\/([a-z0-9_-]{1,64})\/([a-z0-9]{1,13})$/.exec(requested);
  if (story) {
    const [, date, platform, key] = story;
    const day = await loadBrief(env, date);
    const boards = day?.boards.filter(board => board.platform === platform) ?? [];
    const items = boards.length === 1 ? boards[0].items.filter(item => briefStoryKey(item) === key) : [];
    if (!day || items.length !== 1) {
      return json({ error: true, status: 404, msg: "No unique story matches this citation." }, 404);
    }
    return publicBrief({ ...day, boards: [{ ...boards[0], items }] }, { scope: "story" });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(requested)) {
    return json({ error: true, status: 400, msg: "Date must be YYYY-MM-DD." }, 400);
  }
  const day = await loadBrief(env, requested);
  if (!day) {
    return json(
      {
        error: true,
        status: 404,
        msg: `No brief for ${requested}. It is written once a day and cannot be backfilled.`,
        available_hint: "GET /brief returns the newest one.",
      },
      404,
    );
  }
  return publicBrief(day);
}

// --- free tier -------------------------------------------------------------

interface RawItem {
  rank: number;
  title: string;
  url: string;
  extra?: string;
  description?: string;
  thumbnail?: string;
  published_at?: string;
  duration_sec?: number;
  interactions?: {
    views?: string;
    likes?: string;
    comments?: string;
    saves?: string;
  };
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

/**
 * The free tier reads a snapshot. It never reaches upstream.
 *
 * Scheduled collectors publish versioned R2 snapshots and atomically replace
 * current only after a run passes its quality threshold. Public requests never
 * call the paid upstream API, so no request parameter can buy a refresh.
 */
const SNAPSHOT_MEMO_MS = 300_000;

/**
 * Aliases so both the shard names and the short URL names work:
 * /v1/snapshot/ent and /v1/snapshot/entertainment must hit the same vertical.
 */
/** The only shard the service reads. Everything else in KV is legacy. */
const WATCH_SHARD_KEY = "snapshot:watch:0";
// The boards we scrape ourselves, because tophub stopped updating them
// (Xiaohongshu, Pinduoduo) or never had them at all (WeChat official accounts).
const REBANG_SHARD_KEY = "snapshot:rebang:0";

const CATEGORY_ALIASES: Record<string, string> = {
  ent: "ent",
  entertainment: "ent",
  community: "community",
  news: "news",
  tech: "tech",
  shopping: "shopping",
  finance: "finance",
  watch: "watch",
  rebang: "rebang",
};

interface SnapshotBoard extends MergeBoard {
  hashid: string;
  name: string;
  display: string;
  domain: string;
  items: RawItem[];
  /** Vertical, assigned when the board was added to the watchlist. */
  group?: string;
  /**
   * Every vertical this board belongs to, primary first; `group` is `groups[0]`.
   * A mixed board (WeChat accounts, Weibo hot search) lists several — the point
   * of tags is that `?category=tech` should surface WeChat's tech stories
   * without pretending the whole board is a tech board.
   */
  groups?: string[];
  error?: string;
  source_fetched_at?: string | null;
  last_success_at?: string;
  last_attempt_at?: string;
  degraded?: boolean;
  stale?: boolean;
  last_error?: string;
  content_hash?: string;
}

/** What tophub POSTs to /webhook/tophub, plus the arrival stamp we add. */
interface WebhookBoard {
  hashid: string;
  name: string;
  display: string;
  domain: string;
  items: RawItem[];
  received_at?: string;
  delivery_id?: string;
  content_hash?: string;
}

interface ShardPayload extends MergeCurrentPayload {
  schema_version?: string;
  category: string;
  shard: number;
  generated_at: string;
  run_id?: string;
  attempted_at?: string;
  counts?: { attempted: number; succeeded: number; served: number; degraded: number };
  boards: SnapshotBoard[];
}

const shardMemo = new Map<string, { at: number; data: ShardPayload }>();

async function readShard(env: Env, key: string): Promise<ShardPayload | null> {
  const match = /^snapshot:(watch|rebang):0$/.exec(key);
  const r2Preferred = Boolean(env.SNAPSHOTS && match);
  const hit = shardMemo.get(key);
  if (!r2Preferred && hit && Date.now() - hit.at < SNAPSHOT_MEMO_MS) return hit.data;
  let raw: ShardPayload | null = null;
  if (env.SNAPSHOTS && match) {
    try {
      const object = await env.SNAPSHOTS.get(`v2/sources/${match[1]}/current.json`);
      raw = object ? await object.json() as ShardPayload : null;
      if (raw && Array.isArray(raw.boards)) return raw;
    } catch {
      // Legacy KV is a migration fallback, never a required second read.
    }
  }
  if (!raw) raw = (await env.BRIEFS?.get(key, "json")) as ShardPayload | null;
  if (!raw || !Array.isArray(raw.boards)) return null;
  // Unbounded growth would leak across a long-lived isolate; 200 shards covers
  // the whole catalogue with room for the category keys.
  if (shardMemo.size > 200) shardMemo.clear();
  shardMemo.set(key, { at: Date.now(), data: raw });
  return raw;
}

/**
 * Every board the service publishes, from both shards.
 *
 * Two write paths feed this: the webhook for boards tophub still updates
 * (watch shard) and our own scraper for the ones it dropped or never had
 * (rebang shard). Xiaohongshu and Pinduoduo are present in both — the watchlist
 * still lists them — so scraped wins and duplicates are dropped.
 */
async function mergedBoards(env: Env): Promise<SnapshotBoard[]> {
  const watch = await readShard(env, WATCH_SHARD_KEY);
  const rebang = await readShard(env, REBANG_SHARD_KEY);
  const seen = new Set<string>();
  const out: SnapshotBoard[] = [];
  for (const b of [...(rebang?.boards ?? []), ...(watch?.boards ?? [])]) {
    if (seen.has(b.hashid)) continue;
    seen.add(b.hashid);
    out.push(b);
  }
  return out;
}

/**
 * Every vertical a board belongs to, primary first.
 *
 * `group` stays authoritative for boards we never tagged, so this is safe to
 * call on the whole catalogue. Aliases are resolved here rather than at write
 * time: old shards still say `entertainment`, and a rename should not require
 * rewriting KV.
 */
function boardGroups(b: SnapshotBoard): string[] {
  const raw = b.groups?.length ? b.groups : [b.group ?? "news"];
  const resolved = [...new Set(raw.map((g) => CATEGORY_ALIASES[g] ?? g))];
  // A board tagged `general` is mixed by definition (WeChat accounts, Weibo
  // hot search, Xiaohongshu). Whichever order the shard happens to store, it
  // belongs there first — otherwise /v1/catalogue and /v1/categories disagree
  // about where the same board lives, and a caller filtering by one gets a
  // different answer than the other. Fixed here rather than in KV because the
  // webhook writer is not ours to reorder.
  const at = resolved.indexOf("general");
  if (at > 0) {
    resolved.splice(at, 1);
    resolved.unshift("general");
  }
  return resolved;
}

const NO_SNAPSHOT = {  error: true,
  status: 503,
  msg: "No snapshot published yet. Run `hotlens-snapshot` on the machine holding the key; until then there is nothing to serve.",
};

// --- webhook intake -------------------------------------------------------
//
// tophub pushes one board per update as a POST, billed 1u per push upstream.
// Unregistered but valid deliveries are acknowledged with ignored:true to avoid
// paid retries; registered data returns stored:true only after durable R2 writes.
//
// R2 is durable storage; Cache API is only a best-effort per-PoP accelerator.
// Daily accounting starts when durable R2 deliveries were activated. Older
// dates must remain on the historical KV ledger instead of being backfilled as
// false zero-delivery days.
const WEBHOOK_PATH = "/webhook/tophub";
const R2_WEBHOOK_STATS_START = "2026-12-03";

function webhookCacheKey(hashid: string): Request {
  // The URL is only a key; nothing is ever routed here. The version segment
  // retires earlier writes wholesale — Pop-local, instant, no delete needed.
  // Bumped to v2 after smoke-test payloads proved unremovable by `purge`:
  // Cache API is per-POP, so a delete only lands on the datacenter that
  // answered it while reads elsewhere still hit the stale copy.
  return new Request(`https://api.hotlens.ai/__wb/v2/${hashid}`, { method: "GET" });
}

async function readWebhookBoard(env: Env, hashid: string): Promise<WebhookBoard | null> {
  try {
    const object = await env.SNAPSHOTS?.get(`v2/webhook/boards/${hashid}/current.json`);
    if (object) return await object.json() as WebhookBoard;
  } catch {}
  try {
    const hit = await caches.default.match(webhookCacheKey(hashid));
    if (!hit) return null;
    return (await hit.json()) as WebhookBoard;
  } catch {
    return null;
  }
}

/** Rolled-up delivery ledger; current aggregates live in R2, history may be KV. */
interface WebhookStats {
  date: string;
  total: number;
  boards: Record<string, { name: string; hits: number; last: string }>;
  generated_at?: string;
}

function validStatsDate(date: string): boolean {
  const ms = Date.parse(date + "T00:00:00Z");
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(ms) &&
    new Date(ms).toISOString().slice(0, 10) === date && ms <= Date.now();
}

function validAggregate(raw: WebhookStats, date: string): boolean {
  if (raw?.date !== date || !Number.isSafeInteger(raw.total) || !raw.boards ||
      typeof raw.boards !== "object" || Array.isArray(raw.boards) ||
      (date >= R2_WEBHOOK_STATS_START && !validIso(raw.generated_at))) return false;
  const boards = Object.values(raw.boards);
  return boards.every(row => Number.isSafeInteger(row?.hits) && row.hits > 0) &&
    boards.reduce((sum, row) => sum + row.hits, 0) === raw.total;
}

async function readWebhookStats(env: Env, date: string): Promise<Response> {
  const unavailable = (status: number, msg: string) => json({
    error: true, status, msg, date, live: false, total: null, cost_yuan: null,
  }, status, { "cache-control": "no-store" });
  if (!validStatsDate(date)) return unavailable(400, "Expected a valid UTC date no later than today.");
  const useR2 = date >= R2_WEBHOOK_STATS_START;
  if (useR2 ? !env.SNAPSHOTS : !env.BRIEFS) return unavailable(503, "Ledger is not configured.");
  try {
    const raw = (useR2
      ? await (await env.SNAPSHOTS!.get(`v2/webhook/stats/${date}.json`))?.json()
      : await env.BRIEFS!.get(`wh:stats:${date}`, "json")) as WebhookStats | null | undefined;
    if (raw == null) return unavailable(404, "No saved aggregate for this date.");
    if (!validAggregate(raw, date)) return unavailable(503, "Invalid saved aggregate.");
    return json(publicWebhookStats(raw, useR2 ? "r2-daily-aggregate" : "legacy-kv",
      useR2 ? "Daily aggregate rebuilt from immutable R2 deliveries; not a real-time counter."
        : "Historical KV ledger; not updated by R2 webhook deliveries."));
  } catch {
    return unavailable(503, "Cannot read the delivery ledger.");
  }
}

function publicWebhookStats(raw: WebhookStats, storage: "r2-daily-aggregate" | "legacy-kv", note: string) {
  const boards = Object.entries(raw.boards ?? {})
    .map(([hashid, value]) => ({ hashid, name: value.name, hits: value.hits, last: value.last }))
    .sort((a, b) => b.hits - a.hits || a.hashid.localeCompare(b.hashid));
  return {
    date: raw.date,
    total: raw.total,
    distinct_boards: boards.length,
    cost_yuan: Number((raw.total / 100).toFixed(2)),
    boards,
    storage,
    live: false,
    generated_at: raw.generated_at ?? null,
    note: note + " cost_yuan is an estimate at CNY 0.01 per recorded delivery, not an invoice.",
  };
}

function equalSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

function validIso(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

async function hmacHex(secret: string, value: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function handleTophubWebhook(
  request: Request,
  env: Env,
): Promise<Response> {
  if ((!env.HOTLENS_WEBHOOK_SECRET && !env.HOTLENS_WEBHOOK_URL_SECRET) || !env.SNAPSHOTS) {
    return json({ error: true, status: 503, stored: false, msg: "Authenticated R2 webhook is not configured." }, 503);
  }
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 1024 * 1024) return json({ error: true, status: 413, stored: false, msg: "Webhook body is too large." }, 413);
  const raw = await request.text().catch(() => "");
  if (raw.length > 1024 * 1024) return json({ error: true, status: 413, stored: false, msg: "Webhook body is too large." }, 413);
  const timestamp = request.headers.get("x-hotlens-timestamp") ?? "";
  let deliveryId = request.headers.get("x-hotlens-delivery-id") ?? "";
  const signature = request.headers.get("x-hotlens-signature") ?? "";
  if (timestamp || deliveryId || signature) {
    const timestampSeconds = Number(timestamp);
    if (!env.HOTLENS_WEBHOOK_SECRET || !/^[A-Za-z0-9._-]{1,128}$/.test(deliveryId) || !Number.isFinite(timestampSeconds) || Math.abs(Date.now() / 1000 - timestampSeconds) > 300) {
      return json({ error: true, status: 401, stored: false, msg: "Webhook timestamp or delivery id is invalid." }, 401);
    }
    const expected = await hmacHex(env.HOTLENS_WEBHOOK_SECRET, `${timestamp}.${deliveryId}.${raw}`);
    if (!equalSecret(signature, expected)) {
      return json({ error: true, status: 401, stored: false, msg: "Bad webhook signature." }, 401);
    }
  } else {
    // The provider supports a callback URL but not signature headers. Require a
    // separate high-entropy URL key and dedupe identical raw deliveries by hash.
    const urlKey = new URL(request.url).searchParams.get("key") ?? "";
    if (!env.HOTLENS_WEBHOOK_URL_SECRET || !equalSecret(urlKey, env.HOTLENS_WEBHOOK_URL_SECRET)) {
      return json({ error: true, status: 401, stored: false, msg: "Webhook authentication is required." }, 401);
    }
    deliveryId = `content-${await sha256Hex(raw)}`;
  }
  let body: WebhookBoard;
  try {
    body = JSON.parse(raw) as WebhookBoard;
  } catch {
    // Still 200: a malformed body means the payload is not ours to keep, but a
    // 4xx/5xx would trigger retries that cost 1u each and deliver nothing.
    return json({ ok: true, stored: false, msg: "Body was not JSON." });
  }

  const hashid = body?.hashid;
  const registered = REGISTRY_BY_ID[hashid];
  if (typeof hashid === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(hashid) && !registered) {
    // The upstream account can subscribe to more boards than HotLens exposes.
    // Acknowledge valid out-of-scope deliveries so the provider does not spend
    // three paid retries on data we deliberately do not serve.
    return json({ ok: true, stored: false, ignored: true, reason: "unregistered", hashid });
  }
  if (!registered || !Array.isArray(body?.items) || body.items.length > 200) {
    console.info("HotLens webhook rejected board", JSON.stringify({
      hashid: typeof hashid === "string" ? hashid : null,
      bodyKeys: body && typeof body === "object" ? Object.keys(body).slice(0, 12) : [],
      registered: Boolean(registered),
      itemsIsArray: Array.isArray(body?.items),
      itemCount: Array.isArray(body?.items) ? body.items.length : null,
    }));
    return json({ error: true, status: 422, stored: false, msg: "Unknown hashid or invalid items." }, 422);
  }
  for (const item of body.items) {
    if (typeof item?.title !== "string" || item.title.length > 2000 || typeof item?.url !== "string" || item.url.length > 8192 || !/^https?:\/\//.test(item.url)) {
      console.info("HotLens webhook rejected item", JSON.stringify({
        hashid,
        titleType: typeof item?.title,
        urlType: typeof item?.url,
        urlProtocol: typeof item?.url === "string" ? item.url.slice(0, 8) : null,
      }));
      return json({ error: true, status: 422, stored: false, msg: "Webhook contains an invalid item." }, 422);
    }
  }

  const deliveryKey = `v2/webhook/deliveries/${deliveryId}.json`;
  if (await env.SNAPSHOTS.get(deliveryKey)) {
    return json({ ok: true, stored: true, duplicate: true, hashid });
  }
  const payload: WebhookBoard = {
    hashid,
    name: registered.name,
    display: registered.display,
    domain: registered.domain,
    items: body.items,
    received_at: new Date().toISOString(),
    delivery_id: deliveryId,
    content_hash: await sha256Hex(JSON.stringify(body.items)),
  };
  const serialized = JSON.stringify(payload);
  try {
    await env.SNAPSHOTS.put(deliveryKey, serialized, { httpMetadata: { contentType: "application/json" } });
    await env.SNAPSHOTS.put(`v2/webhook/boards/${hashid}/current.json`, serialized, { httpMetadata: { contentType: "application/json" } });
  } catch (error) {
    return json({ error: true, status: 503, stored: false, msg: error instanceof Error ? error.message : String(error) }, 503);
  }

  // Cache is only an accelerator; durable R2 writes have already completed.
  try {
    await caches.default.put(webhookCacheKey(hashid), new Response(serialized, {
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "max-age=86400" },
    }));
  } catch {}
  try {
    env.WH_METRICS?.writeDataPoint({
      blobs: [hashid, registered.name, registered.domain, registered.display, deliveryId],
      doubles: [1, body.items.length, Date.now()],
      indexes: [],
    });
  } catch {}
  return json({ ok: true, stored: true, hashid, content_hash: payload.content_hash });
}

function knownTime(value: string | null | undefined): string | null {
  return value && comparableSourceTime(value) ? value : null;
}

function boardAvailability(board: SnapshotBoard, freshAfterMinutes: number) {
  const parsed = comparableSourceTime(board.source_fetched_at);
  const ageSeconds = parsed ? Math.floor((Date.now() - parsed) / 1000) : null;
  const hasData = Array.isArray(board.items) && board.items.length > 0;
  const stale = !hasData || board.stale === true || ageSeconds === null || ageSeconds > freshAfterMinutes * 60;
  return {
    status: !hasData ? "unavailable" : stale ? "stale" : "fresh",
    degraded: board.degraded === true,
    age_seconds: ageSeconds,
    last_success_at: knownTime(board.last_success_at) ?? knownTime(board.source_fetched_at),
    last_attempt_at: board.last_attempt_at ?? null,
    ...(board.last_error ? { reason: board.last_error } : {}),
  };
}

type FreshestBoard =
  | { source: "snapshot"; board: SnapshotBoard }
  | { source: "webhook"; board: WebhookBoard };

function comparableSourceTime(value: string | null | undefined): number {
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) && parsed <= Date.now() ? parsed : 0;
}

function freshestBoard(snapshot: SnapshotBoard | undefined, webhook: WebhookBoard | null): FreshestBoard | null {
  const hasSnapshot = Boolean(snapshot?.items?.length);
  const hasWebhook = Boolean(webhook?.items?.length);
  if (!hasSnapshot && !hasWebhook) return null;
  if (!hasSnapshot) return { source: "webhook", board: webhook as WebhookBoard };
  if (!hasWebhook) return { source: "snapshot", board: snapshot as SnapshotBoard };
  const snapshotAt = comparableSourceTime(snapshot?.source_fetched_at);
  const webhookAt = comparableSourceTime(webhook?.received_at);
  return webhookAt >= snapshotAt
    ? { source: "webhook", board: webhook as WebhookBoard }
    : { source: "snapshot", board: snapshot as SnapshotBoard };
}

async function serveFromSnapshot(env: Env, hashid: string, limit: number): Promise<Response> {
  const registered = REGISTRY_BY_ID[hashid];
  if (!registered) {
    return json({ error: true, status: 404, msg: `${hashid} is not in HotLens. Call GET /v1/catalogue for supported boards.` }, 404);
  }

  const source = registered.source === "rebang" ? "rebang" : "watch";
  const [live, shard] = await Promise.all([
    source === "watch" ? readWebhookBoard(env, hashid) : null,
    readShard(env, `snapshot:${source}:0`),
  ]);
  const board = shard?.boards.find((candidate) => candidate.hashid === hashid);
  const selected = freshestBoard(board, live);

  // A tie keeps the push copy. Missing, invalid and future timestamps never
  // beat a valid snapshot time; an only remaining webhook is still last-good.
  if (selected?.source === "webhook") {
    const live = selected.board;
    const items = live.items.slice(0, limit);
    const availability = boardAvailability({ ...live, source_fetched_at: live.received_at }, registered.fresh_after_minutes);
    return json({
      data: {
        ...live,
        category: registered.primary_category,
        groups: [...registered.categories],
        source_fetched_at: knownTime(live.received_at),
        stale: availability.status !== "fresh",
        degraded: availability.degraded,
        items,
      },
      source: "webhook",
      generated_at: knownTime(live.received_at),
      snapshot_age_minutes: availability.age_seconds === null ? null : Math.floor(availability.age_seconds / 60),
      availability,
      count: items.length,
    });
  }
  if (!shard || !board) {
    return json({ error: true, status: 503, msg: `${hashid} is registered but no last-good snapshot is available.`, hashid }, 503);
  }
  if (board.error && (!board.items || board.items.length === 0)) {
    return json({ error: true, status: 502, msg: `This board has no usable snapshot: ${board.error}`, hashid, generated_at: shard.generated_at }, 502);
  }

  const items = board.items.slice(0, limit);
  const availability = boardAvailability(board, registered.fresh_after_minutes);
  return json(
    {
      data: {
        hashid: registered.hashid,
        name: registered.name,
        display: registered.display,
        domain: registered.domain,
        category: registered.primary_category,
        groups: [...registered.categories],
        source_fetched_at: knownTime(board.source_fetched_at),
        last_attempt_at: board.last_attempt_at ?? null,
        degraded: board.degraded === true,
        stale: availability.status !== "fresh",
        last_error: board.last_error,
        content_hash: board.content_hash,
        items,
      },
      source: "snapshot",
      generated_at: knownTime(shard.generated_at),
      snapshot_age_minutes: availability.age_seconds === null ? null : Math.floor(availability.age_seconds / 60),
      availability,
      count: items.length,
    },
    200,
    { "x-hotlens-source": "snapshot", "cache-control": "public, max-age=300" },
  );
}

/**
 * A slice of one vertical.
 *
 * Returns `boards` boards, default 3, not the whole vertical. The full `news`
 * vertical is 442 boards and 2.5 MB -- measured 2026-12-02, it did not finish
 * transferring in 90 seconds, so a caller asking for "news" would time out
 * before seeing a single headline. Only the shards needed to satisfy the
 * request are read, which keeps a 3-board answer at one KV read.
 */
/**
 * One vertical, from the single watchlist shard.
 *
 * There is exactly one shard now. The service covers the boards the user
 * subscribes to (35 of them), not the upstream catalogue's 1,758 — scraping
 * everything twice a day cost about ¥1,055/month for boards nobody asked for.
 * A vertical is therefore a filter over one shard, not a walk across many.
 */
function snapshotTimestamp(shards: Array<ShardPayload | null>, boards: SnapshotBoard[]): string | null {
  const values = [
    ...shards.map((shard) => shard?.generated_at),
    ...boards.map((board) => board.source_fetched_at),
  ];
  const valid = values.map(comparableSourceTime).filter(time => time > 0);
  return valid.length ? new Date(Math.max(...valid)).toISOString() : null;
}

async function serveCategorySnapshot(env: Env, category: string, maxBoards: number): Promise<Response> {
  const canonical = CATEGORY_ALIASES[category] ?? category;
  const boards = await mergedBoards(env);
  if (!boards.length) return json(NO_SNAPSHOT, 503);
  const byId = new Map(boards.map((board) => [board.hashid, board]));
  const registered = BOARD_REGISTRY.filter((board) => (board.categories as readonly string[]).includes(canonical));
  if (!registered.length) {
    return json({ error: true, status: 404, msg: `No board in the ${canonical} vertical.` }, 404);
  }

  const pool = (await Promise.all(registered.map(async (registeredBoard) => {
    const existing = byId.get(registeredBoard.hashid);
    const live = registeredBoard.source === "rebang" ? null : await readWebhookBoard(env, registeredBoard.hashid);
    const selection = freshestBoard(existing, live);
    const selected = selection?.source === "webhook"
      ? { ...selection.board, source_fetched_at: selection.board.received_at ?? null }
      : selection?.board;
    const base: SnapshotBoard = selected ?? existing ?? {
      hashid: registeredBoard.hashid,
      name: registeredBoard.name,
      display: registeredBoard.display,
      domain: registeredBoard.domain,
      items: [],
      source_fetched_at: null,
      stale: true,
      error: "no snapshot is available",
    };
    const availability = boardAvailability(base, registeredBoard.fresh_after_minutes);
    return {
      ...base,
      source_fetched_at: knownTime(base.source_fetched_at),
      last_success_at: availability.last_success_at ?? undefined,
      stale: availability.status !== "fresh",
      name: registeredBoard.name,
      display: registeredBoard.display,
      domain: registeredBoard.domain,
      group: registeredBoard.primary_category,
      groups: [...registeredBoard.categories],
      source: selection?.source ?? "none",
      availability,
    };
  }))).sort((a, b) => Number(b.items.length > 0) - Number(a.items.length > 0));
  const served = pool.filter((board) => board.items.length > 0).length;
  const unavailable = pool.filter((board) => board.availability.status === "unavailable").length;

  return json(
    {
      data: {
        category: canonical,
        generated_at: snapshotTimestamp(
          [await readShard(env, WATCH_SHARD_KEY), await readShard(env, REBANG_SHARD_KEY)],
          pool,
        ),
        attempted: pool.length,
        ok: served,
        served,
        unavailable,
        degraded: pool.filter((board) => board.availability.degraded).length,
        returned: Math.min(maxBoards, pool.length),
        boards: pool.slice(0, maxBoards),
      },
    },
    200,
    { "cache-control": "public, max-age=300" },
  );
}

const CATEGORY_CID: Record<string, string> = {
  news: "1", tech: "2", ent: "3", community: "4", shopping: "5",
  finance: "6", government: "9", newspaper: "12", general: "-1",
};

function catalogueEntries(): Array<Record<string, unknown>> {
  return BOARD_REGISTRY.map((board) => ({
    hashid: board.hashid,
    name: board.name,
    display: board.display,
    domain: board.domain,
    cid: CATEGORY_CID[board.primary_category] ?? "-1",
    category: board.primary_category,
    groups: [...board.categories],
    source: board.source,
  }));
}

/**
 * Every board in the service, grouped by vertical.
 *
 * The registry is stable inventory. A failed collection changes availability,
 * not whether the board exists, so directory reads never require snapshot I/O.
 */
async function categoriesPayload(env: Env): Promise<Response> {
  const [watch, rebang] = await Promise.all([
    readShard(env, WATCH_SHARD_KEY).catch(() => null),
    readShard(env, REBANG_SHARD_KEY).catch(() => null),
  ]);
  const grouped: Record<string, { en: string; zh: string; boards: Array<{ hashid: string; name: string; display: string; domain: string; primary: string; groups: string[] }> }> = {};
  for (const board of BOARD_REGISTRY) {
    const groups = [...board.categories];
    const primary = board.primary_category;
    for (const key of groups) {
      const bucket = (grouped[key] ??= {
        en: CATEGORY_LABELS[key]?.en ?? key,
        zh: CATEGORY_LABELS[key]?.zh ?? key,
        boards: [],
      });
      bucket.boards.push({ hashid: board.hashid, name: board.name, display: board.display, domain: board.domain, primary, groups });
    }
  }
  return json(
    {
      service: "hotlens-api",
      note: "Stable board inventory. Read availability and timestamps from GET /v1/boards/:hashid or /v1/snapshot/:category.",
      generated_at: snapshotTimestamp([watch, rebang], []),
      total: BOARD_REGISTRY.length,
      categories: grouped,
    },
    200,
    { "cache-control": "public, max-age=300" },
  );
}

function landing(): Response {
  return json({
    service: "hotlens-api",
    purpose: "Free hot lists from Chinese platforms — media, e-commerce, tech, AI, finance, community. No key, no signup, no charge.",
    drop_in: {
      note: "Paths and response shapes match api.tophubdata.com. Change the host and nothing else.",
      example: "curl https://api.hotlens.ai/nodes/KqndgxeLl9",
    },
    endpoints: [
      { endpoint: "GET /nodes?p=N", note: "Catalogue, 100 boards per page, same shape as upstream. p=1 is the first page." },
      { endpoint: "GET /nodes/:hashid", note: "One board's items. ?limit=N (default 50, max 100)." },
      { endpoint: "GET /v1/boards/:hashid", note: "Same board in this service's native shape, with a `source` field." },
      { endpoint: "GET /v1/snapshot/:category", note: "One vertical: news, tech, ent, community, shopping, finance, government, newspaper, general. ?boards=N (default 3, max 50)." },
      { endpoint: "GET /v1/catalogue", note: "Every board, one response." },
      { endpoint: "GET /v1/categories", note: "The curated set, grouped, for a first call." },
      { endpoint: "GET /brief", note: "Latest available English brief. Check the edition date." },
      { endpoint: "GET /brief/:date/:board/:story", note: "A cited bilingual story. Use the dated JSON URL from Cite." },
      { endpoint: "GET /headlines.xml", note: "RSS with one item per board per edition for title filters." },
      { endpoint: "GET /brief.xml", note: "RSS previews of available editions from the last seven calendar days in China." },
    ],
    not_available: {
      note: "These exist upstream but are not mirrored here. What we do serve is free and needs no key.",
      list: ["/search", "/hot", "/calendar/*", "/historys", "/nodes/:hashid/historys"],
    },
    caching: "Each board is served from the fresher valid webhook or snapshot copy. `source` and `source_fetched_at` identify the data you got; stale data is never presented as freshly collected.",
  });
}

async function handleSnapshotIngest(request: Request, env: Env, source: string): Promise<Response> {
  if (!env.SNAPSHOTS || !env.HOTLENS_INGEST_SECRET) {
    return json({ error: true, status: 503, msg: "R2 ingest is not configured." }, 503);
  }
  if (source !== "watch" && source !== "rebang") {
    return json({ error: true, status: 405, msg: "Snapshot ingest accepts watch or rebang." }, 405);
  }
  if (request.headers.get("authorization") !== `Bearer ${env.HOTLENS_INGEST_SECRET}`) {
    return json({ error: true, status: 401, msg: "Bad ingest credential." }, 401);
  }
  if (request.method === "GET") {
    const object = await env.SNAPSHOTS.get(`v2/sources/${source}/current.json`);
    if (!object) return json({ error: true, status: 404, msg: "No current snapshot." }, 404);
    return json(await object.json(), 200, { "cache-control": "no-store" });
  }
  if (request.method !== "POST") {
    return json({ error: true, status: 405, msg: "Snapshot ingest accepts GET or POST." }, 405);
  }
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > 5 * 1024 * 1024) return json({ error: true, status: 413, msg: "Snapshot is too large." }, 413);
  const text = await request.text();
  if (text.length > 5 * 1024 * 1024) return json({ error: true, status: 413, msg: "Snapshot is too large." }, 413);
  let payload: ShardPayload;
  try {
    payload = JSON.parse(text) as ShardPayload;
  } catch {
    return json({ error: true, status: 400, msg: "Snapshot must be valid JSON." }, 400);
  }
  if (payload.schema_version !== "2.0" || payload.category !== source || !/^[A-Za-z0-9._-]+$/.test(payload.run_id ?? "") || !Array.isArray(payload.boards)) {
    return json({ error: true, status: 422, msg: "Snapshot v2 envelope is invalid." }, 422);
  }
  const expectedOrigin = source === "watch" ? "tophub" : "rebang";
  for (const board of payload.boards) {
    const registered = REGISTRY_BY_ID[board.hashid];
    if (!registered || registered.source !== expectedOrigin || !Array.isArray(board.items)) {
      return json({ error: true, status: 422, msg: `Board ${board.hashid} is not owned by ${source}.` }, 422);
    }
  }
  try {
    const serialized = JSON.stringify(payload);
    const key = `v2/snapshots/${source}/${payload.run_id}.json`;
    const created = await env.SNAPSHOTS.put(key, serialized, {
      httpMetadata: { contentType: "application/json" },
      onlyIf: { etagDoesNotMatch: "*" },
    });
    if (created === null) {
      const stored = await env.SNAPSHOTS.get(key);
      if (!stored) throw new Error("Snapshot not readable");
      if (JSON.stringify(await stored.json()) !== serialized) {
        return json({ error: true, status: 409, stored: false, msg: "Snapshot run_id already used." }, 409);
      }
    }
    await updateCurrent(env.SNAPSHOTS, `v2/sources/${source}/current.json`, (current) =>
      mergePublishedShard(current, payload)
    );
  } catch (error) {
    return json({ error: true, status: 503, stored: false, msg: error instanceof Error ? error.message : String(error) }, 503);
  }
  shardMemo.delete(`snapshot:${source}:0`);
  return json({ stored: true, source, run_id: payload.run_id });
}

async function handleWebhookStatsRebuild(request: Request, env: Env, date: string): Promise<Response> {
  if (!env.SNAPSHOTS || !env.HOTLENS_INGEST_SECRET) {
    return json({ error: true, status: 503, msg: "R2 stats rebuild is not configured." }, 503);
  }
  if (request.headers.get("authorization") !== `Bearer ${env.HOTLENS_INGEST_SECRET}`) {
    return json({ error: true, status: 401, msg: "Bad ingest credential." }, 401);
  }
  if (request.method !== "POST") {
    return json({ error: true, status: 405, msg: "Stats rebuild accepts POST only." }, 405);
  }
  return rebuildWebhookStats(env, date);
}

async function rebuildWebhookStats(env: Env, date: string): Promise<Response> {
  if (!env.SNAPSHOTS) throw new Error("Missing webhook storage");
  if (!validStatsDate(date) || date < new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10)) {
    return json({ error: true, status: 400, msg: "Rebuilds require today or one of the preceding six UTC dates." }, 400);
  }
  if (date < R2_WEBHOOK_STATS_START) {
    return json({ error: true, status: 400, msg: "This date predates R2 deliveries; read the legacy KV ledger instead." }, 400);
  }

  const aggregate: WebhookStats = { date, total: 0, boards: {}, generated_at: new Date().toISOString() };
  try {
    let cursor: string | undefined;
    do {
      const page = await env.SNAPSHOTS.list({ prefix: "v2/webhook/deliveries/", limit: 1000, ...(cursor ? { cursor } : {}) });
      for (const listed of page.objects) {
        const uploaded = new Date(listed.uploaded);
        // uploaded is only a cheap prefilter; received_at is authoritative.
        if (!Number.isFinite(uploaded.getTime()) || uploaded.toISOString().slice(0, 10) !== date) continue;
        const object = await env.SNAPSHOTS.get(listed.key);
        if (!object) throw new Error("A listed delivery is unavailable.");
        const delivery = await object.json() as WebhookBoard;
        if (!delivery.hashid || !validIso(delivery.received_at) || delivery.received_at.slice(0, 10) !== date) continue;
        const current = aggregate.boards[delivery.hashid] ??= {
          name: delivery.name || REGISTRY_BY_ID[delivery.hashid]?.name || delivery.hashid,
          hits: 0,
          last: delivery.received_at,
        };
        current.hits += 1;
        if (Date.parse(delivery.received_at) > Date.parse(current.last)) current.last = delivery.received_at;
        aggregate.total += 1;
      }
      if (page.truncated && !page.cursor) throw new Error("R2 stats listing was truncated without a cursor.");
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);

    const key = `v2/webhook/stats/${date}.json`;
    const prior = await env.SNAPSHOTS.get(key);
    if (prior) {
      const previous = await prior.json() as WebhookStats;
      if (!validAggregate(previous, date) || Object.entries(previous.boards).some(
        ([id, board]) => (aggregate.boards[id]?.hits ?? 0) < board.hits
      )) return json({ error: true, status: 409, stored: false, msg: "Rebuild would lose recorded deliveries." }, 409);
    }
    const stored = await env.SNAPSHOTS.put(key, JSON.stringify(aggregate), {
      httpMetadata: { contentType: "application/json" },
      onlyIf: prior?.etag ? { etagMatches: prior.etag } : { etagDoesNotMatch: "*" },
    });
    if (!stored) return json({ error: true, status: 409, stored: false, msg: "Concurrent ledger update." }, 409);
  } catch (error) {
    return json({ error: true, status: 503, stored: false, msg: error instanceof Error ? error.message : String(error) }, 503);
  }

  return json({
    stored: true,
    ...publicWebhookStats(
      aggregate,
      "r2-daily-aggregate",
      "Daily aggregate rebuilt from immutable R2 deliveries; not a real-time counter.",
    ),
  });
}

// Separate from collection. This slot must never reserve or dispatch a board.
async function rebuildRecentStats(env: Env, scheduledTime: number) {
  if (!env.SNAPSHOTS) throw new Error("Missing webhook storage");
  const failures: string[] = [];
  const totals: Record<string, number> = {};
  for (let offset = 0; offset < 7; offset++) {
    const date = new Date(scheduledTime - offset * 86400000).toISOString().slice(0, 10);
    const result = await rebuildWebhookStats(env, date);
    if (!result.ok) failures.push(date + "/" + result.status);
    else totals[date] = (await result.json() as { total: number }).total;
  }
  // A later manual rebuild can replace the public ledger. Keep independent evidence.
  const scheduled_at = new Date(scheduledTime).toISOString();
  const receipt = await env.SNAPSHOTS.put(
    "v2/webhook/runs/" + scheduled_at.slice(0, 10) + ".json",
    JSON.stringify({ scheduled_at, finished_at: new Date().toISOString(), totals, failures }),
    { httpMetadata: { contentType: "application/json" } },
  );
  if (!receipt) throw new Error("Missing webhook run receipt");
  if (failures.length) throw new Error("Webhook ledger failures: " + failures.join(", "));
  console.info("HotLens webhook stats rebuilt", new Date(scheduledTime).toISOString());
}

async function readiness(env: Env): Promise<Response> {
  const sources: Record<string, { ok: boolean; boards?: number; generated_at?: string | null; error?: string }> = {};
  for (const source of ["watch", "rebang"] as const) {
    try {
      let payload: ShardPayload | null = null;
      if (env.SNAPSHOTS) {
        const object = await env.SNAPSHOTS.get(`v2/sources/${source}/current.json`);
        payload = object ? await object.json() as ShardPayload : null;
      } else {
        payload = await env.BRIEFS?.get(`snapshot:${source}:0`, "json") as ShardPayload | null;
      }
      if (!payload || !Array.isArray(payload.boards)) throw new Error("current snapshot is missing or malformed");
      sources[source] = { ok: true, boards: payload.boards.length, generated_at: payload.generated_at ?? null };
    } catch (error) {
      sources[source] = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  const ok = Object.values(sources).every((source) => source.ok);
  return json({ data: { status: ok ? "ok" : "unavailable", checked_at: new Date().toISOString(), sources } }, ok ? 200 : 503, { "cache-control": "no-store" });
}

async function handleRequest(request: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    const ingest = url.pathname.match(/^\/admin\/snapshot\/(watch|rebang)$/);
    if (ingest) return handleSnapshotIngest(request, env, ingest[1]);
    if (url.pathname === "/admin/webhook-stats/rebuild") {
      return handleWebhookStatsRebuild(request, env, url.searchParams.get("date") ?? "");
    }

    // Internal consumer API: poll, claim, ack. Routed after admin ingest and
    // before the public webhook intake; existing branch order is unchanged.
    if (url.pathname.startsWith("/internal/")) {
      return routeTaskRequest(request, env);
    }

    // Must precede the GET-only guard: tophub POSTs here, and every retry of a
    // rejected push costs another 1u on their side.
    if (url.pathname === WEBHOOK_PATH) {
      if (request.method !== "POST") {
        return json({ error: true, status: 405, msg: "Webhook accepts POST only." }, 405);
      }
      // Operator escape hatch: durable current is deleted before the optional
      // per-PoP accelerator. This credential is independent of provider keys.
      const purge = url.searchParams.get("purge");
      if (purge) {
        const given = request.headers.get("x-purge-key") ?? "";
        if (!env.HOTLENS_PURGE_SECRET || !equalSecret(given, env.HOTLENS_PURGE_SECRET)) {
          return json({ error: true, status: 401, msg: "Bad purge key." }, 401);
        }
        if (!/^[A-Za-z0-9]+$/.test(purge)) {
          return json({ error: true, status: 400, msg: "Invalid board hashid." }, 400);
        }
        await env.SNAPSHOTS?.delete(`v2/webhook/boards/${purge}/current.json`);
        try { await caches.default.delete(webhookCacheKey(purge)); } catch {}
        return json({ ok: true, purged: purge, durable_deleted: Boolean(env.SNAPSHOTS) });
      }
      return handleTophubWebhook(request, env);
    }

    if ((url.pathname === "/brief.xml" || url.pathname === "/headlines.xml") && (request.method === "GET" || request.method === "HEAD")) {
      return serveFeed(request, env, ctx).catch(() => briefUnavailable(request));
    }

    if (request.method !== "GET") {
      return json({ error: true, status: 405, msg: "Only GET is supported." }, 405);
    }

    if (url.pathname === "/health") return json({ ok: true, service: "hotlens-api", boards: "see /v1/categories" });
    if (url.pathname === "/health/ready") return readiness(env);

    // Daily aggregate from immutable R2 deliveries. Historical KV remains
    // readable for pre-migration dates, but is never presented as live data.
    if (url.pathname === "/wh/stats") {
      return readWebhookStats(env, url.searchParams.get("date") ?? new Date().toISOString().slice(0, 10));
    }
    if (url.pathname === "/" || url.pathname === "/docs") return landing();

    // --- free tier ----------------------------------------------------------
    if (url.pathname === "/v1/categories") return categoriesPayload(env);

    if (url.pathname === "/v1/catalogue") {
      return json({ data: catalogueEntries(), total: BOARD_REGISTRY.length }, 200, { "cache-control": "public, max-age=3600" });
    }

    // --- tophub-compatible surface ------------------------------------------
    // Paths deliberately identical to api.tophubdata.com so a client only has
    // to change the host: /nodes, /nodes/:hashid, same shapes, same params.
    // Everything below reads our own snapshot. Nothing here can reach upstream,
    // which is what makes it safe to leave open to the public: no caller,
    // whatever they send, can spend our credits.
    if (url.pathname === "/nodes" || url.pathname === "/nodes/") {
      return serveNodesPage(env, url);
    }
    const nodesMatch = url.pathname.match(/^\/nodes\/([A-Za-z0-9]+)$/);
    if (nodesMatch) {
      const rawLimit = Number.parseInt(url.searchParams.get("limit") ?? "", 10);
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 50;
      return serveNodesBoard(env, nodesMatch[1], limit, url.searchParams.get("lang") === "en");
    }
    if (
      url.pathname.startsWith("/nodes/") ||
      url.pathname === "/search" ||
      url.pathname === "/hot" ||
      url.pathname === "/historys" ||
      url.pathname.startsWith("/calendar/")
    ) {
      return json(
        {
          error: true,
          status: 501,
          msg: `This path exists on api.tophubdata.com but is not mirrored here. /nodes and /nodes/:hashid are served from our snapshot; search, hot aggregation and calendar are not, because they would bill per call.`,
          available: ["/nodes", "/nodes/:hashid", "/v1/boards/:hashid", "/v1/snapshot/:category", "/v1/catalogue", "/v1/categories", "/brief", "/brief.xml", "/headlines.xml"],
        },
        501,
      );
    }

    /**
 * tophub's /nodes/:hashid, answered from our snapshot.
 *
 * The envelope is byte-compatible with the upstream one — `{data, error,
 * status}` with `logo` and `latest_update_timestamp` included — because the
 * whole point is that a client swaps the hostname and changes nothing else.
 * A missing field would be worse than a wrong value here: it would break
 * parsing in code we cannot see.
 */
async function serveNodesBoard(env: Env, hashid: string, limit: number, wantsEnglish: boolean): Promise<Response> {
  const inner = await serveFromSnapshot(env, hashid, limit);
  const payload = (await inner.json()) as Record<string, unknown>;

  // Pass our own error through in both dialects: `error: true` for old clients
  // that switch on it, the numeric `status` for new ones.
  if (payload.error) {
    return json({ error: true, data: null, status: payload.status ?? 500, msg: payload.msg }, 200);
  }

  const board = payload.data as Record<string, unknown>;
  const items = (board.items as RawItem[] | undefined) ?? [];
  const shardTime = payload.generated_at ?? board.generated_at;
  const generatedAt = validIso(shardTime) ? String(shardTime) : validIso(board.source_fetched_at) ? String(board.source_fetched_at) : null;

  return json(
    {
      error: false,
      status: 200,
      data: {
        hashid: board.hashid,
        name: board.name,
        display: board.display,
        domain: board.domain,
        logo: "",
        items,
        latest_update_timestamp: generatedAt ? Math.floor(Date.parse(generatedAt) / 1000) : null,
      },
      // Extra keys are ignored by tophub clients and make the source of the
      // data explicit to anyone reading the response by hand.
      source: payload.source ?? "snapshot",
      generated_at: generatedAt,
      ...(wantsEnglish
        ? {
            note: "lang=en is not translated here. Titles are the original Chinese; run your own translation if you need English.",
          }
        : {}),
    },
    200,
    { "cache-control": "public, max-age=120" },
  );
}

/**
 * tophub's /nodes, paged a hundred at a time, answered from the catalogue.
 *
 * Paging has to match upstream exactly (`?p=1` is the first page) or a client
 * walking pages will silently skip boards.
 */
async function serveNodesPage(_env: Env, url: URL): Promise<Response> {
  const all = catalogueEntries();
  const page = Math.max(1, Number.parseInt(url.searchParams.get("p") ?? "1", 10) || 1);
  const per = 100;
  const slice = all.slice((page - 1) * per, page * per);
  return json({ error: false, status: 200, data: slice, total: all.length, page, pages: Math.ceil(all.length / per) }, 200, {
    "cache-control": "public, max-age=3600",
  });
}

const freeMatch = url.pathname.match(/^\/v1\/boards\/([A-Za-z0-9]{6,14})$/);
    if (freeMatch) {
      const hashid = freeMatch[1];
      // No metadata lookup and no `fresh` handling: both belonged to the live
      // fetch. The snapshot is the only source, so a request is a pure read.
      const rawLimit = Number.parseInt(url.searchParams.get("limit") ?? "", 10);
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 50;
      return serveFromSnapshot(env, hashid, limit);
    }

    // Whole vertical from the snapshot, e.g. GET /v1/snapshot/finance
    const catMatch = url.pathname.match(/^\/v1\/snapshot\/([a-z]+)$/);
    if (catMatch) {
      const rawBoards = Number.parseInt(url.searchParams.get("boards") ?? "", 10);
      const maxBoards = Number.isFinite(rawBoards) ? Math.min(Math.max(rawBoards, 1), 50) : 3;
      return serveCategorySnapshot(env, catMatch[1], maxBoards);
    }

    // --- English brief ------------------------------------------------------
    if (url.pathname === "/brief" || url.pathname.startsWith("/brief/")) {
      return serveBrief(url.pathname, env).catch(() => briefUnavailable(request));
    }

    // --- nothing else --------------------------------------------------------
    // There used to be a transparent proxy here: any rule in RULES was forwarded
    // to upstream on the caller's key. It is gone, and it must not come back.
    // Every path in RULES is now either answered above from KV or refused with
    // 501, so this branch could only ever be reached by a path added later —
    // exactly the kind of addition that would quietly start spending credits
    // again. A 404 is the right answer for anything not handled explicitly.
    return json(
      {
        error: true,
        status: 404,
        msg: `No such endpoint: ${url.pathname}. Known endpoints are listed at /.`,
      },
      404,
    );
}

export default {
  async fetch(request: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    try {
      return await handleRequest(request, env, ctx);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const storage = /kv|r2|snapshot|storage/i.test(message);
      return json({
        error: true,
        status: 503,
        code: storage ? "STORAGE_UNAVAILABLE" : "UNEXPECTED_WORKER_ERROR",
        msg: storage ? "A snapshot storage dependency is unavailable. Retry shortly; no empty board has been substituted." : "The request could not be completed.",
      }, 503, { "cache-control": "no-store" });
    }
  },
  async scheduled(
    controller: { scheduledTime?: number },
    env: Env,
    ctx: { waitUntil(p: Promise<unknown>): void },
  ): Promise<void> {
    ctx.waitUntil((async () => {
      const now = controller.scheduledTime ?? Date.now();
      if (new Date(now).toISOString().slice(11, 16) === "15:00") {
        if (env.PAYMENT_AUDIT) {
          ctx.waitUntil(env.PAYMENT_AUDIT.run().then(ok => {
            if (!ok) console.warn("Payment audit needs attention");
          }).catch(() => console.warn("Payment audit unavailable")));
        }
        return rebuildRecentStats(env, now);
      }
      const target = browserTarget(now);
      if (target) {
        if (!env.SNAPSHOTS || !env.BROWSER) throw new Error("Missing browser bindings");
        await collectBrowserBoard(target, now, env.SNAPSHOTS, env.BROWSER);
        shardMemo.delete("snapshot:rebang:0");
        return;
      }
      if (!env.TASK_DO || !env.SNAPSHOTS) throw new Error("Missing collection bindings");
      const slot = deriveRunSlot(now);
      if (!await reserveSlot(env.TASK_DO, slot)) return;
      const report = await dispatchScheduled(
        { ...env, TASK_DO: schedulerTasks(env.TASK_DO) }, now,
        (hashid) => liveUpstreamFetch(env.TOPHUB_KEY ?? "", hashid),
      );
      console.info("HotLens collection", JSON.stringify({ slot, ...report }));
    })());
  },
};
