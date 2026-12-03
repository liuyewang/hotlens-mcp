/**
 * api.hotlens.ai
 *
 * Three things live here, in increasing order of how much they cost us:
 *
 * 1. A transparent proxy. Paths, parameters, fields and error codes are the
 *    upstream ones, so existing code changes one string. The caller's key is
 *    forwarded untouched; this Worker holds no credential on this path.
 *
 * 2. A free tier, `/v1/*`. These endpoints answer without a caller key because
 *    the Worker holds one in `TOPHUB_KEY`. That is the whole point: an MCP user
 *    installs the package and reads the boards without signing up for anything.
 *    The cost is capped by serving only a fixed allowlist of boards, cached for
 *    half an hour. A board outside the allowlist still needs the caller's key,
 *    so nobody can sweep 3,992 boards on our balance.
 *
 * 3. An English reading of the day. Built offline (one batch per board, once a
 *    day) and stored in KV, because translating on demand would put a model
 *    bill behind a public endpoint with no way to cap it.
 */

const UPSTREAM = "https://api.tophubdata.com";
const WEB = "https://tophub.today";

/** Board hashids whose translated version is published at /brief. */


/**
 * The full 3,992-board catalogue, parsed once per isolate and reused.
 *
 * Only cold-cache requests for non-curated boards pay this, and they pay it
 * once: without the memo every such request would re-read and re-parse 101 KB
 * of KV just to find a display name.
 */
let catalogueMemo: { at: number; map: Map<string, BoardMeta> } | null = null;
async function loadCatalogue(env: Env): Promise<Map<string, BoardMeta>> {
  if (catalogueMemo && Date.now() - catalogueMemo.at < 600_000) return catalogueMemo.map;
  const stored = (await env.BRIEFS.get("catalogue:v1", "json")) as { data?: BoardMeta[] } | null;
  const map = new Map<string, BoardMeta>();
  for (const b of stored?.data ?? []) if (b?.hashid) map.set(b.hashid, b);
  catalogueMemo = { at: Date.now(), map };
  return map;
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

interface Env {
  BRIEFS?: {
    get(key: string, type: "json"): Promise<unknown>;
    get(key: string, type: "text"): Promise<string | null>;
    put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  };
  /** Our own aggregator key. Set with `wrangler secret put TOPHUB_KEY`. */
  TOPHUB_KEY?: string;
  /**
   * One datapoint per webhook delivery. Billed 1u upstream, so this doubling
   * as a spend ledger is the point — the number of rows *is* the bill.
   */
  WH_METRICS?: {
    writeDataPoint(p: { blobs?: string[]; doubles?: number[]; indexes?: string[] }): void;
  };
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
  items: Array<{ rank: number; title: string; title_en: string; gloss: string; url: string; heat?: string }>;
}

interface BriefDay {
  date: string;
  generated_at: string;
  model: string;
  boards: BriefBoard[];
}

async function loadBrief(env: Env, date: string): Promise<BriefDay | null> {
  if (!env.BRIEFS) return null;
  const raw = await env.BRIEFS.get(`brief:${date}`, "json").catch(() => null);
  return (raw as BriefDay) ?? null;
}

function publicBrief(day: BriefDay, extra: Record<string, unknown> = {}): Response {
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
        items: board.items.map((item) => ({
          rank: item.rank,
          title_en: item.title_en,
          gloss: item.gloss,
          url: item.url,
          ...(item.heat ? { heat: item.heat } : {}),
        })),
      })),
    },
    200,
    { "cache-control": "public, max-age=1800" },
  );
}

// --- free tier -------------------------------------------------------------

interface RawItem {
  rank: number;
  title: string;
  url: string;
  extra?: string;
  description?: string;
  thumbnail?: string;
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
 * Twice a day a machine that owns the aggregator key pulls every promised board
 * into KV (see src/snapshot). The Worker's only job here is a lookup. That
 * inversion is what makes "no key required" affordable across a whole
 * catalogue, and it is also what makes the tier impossible to abuse: no request
 * shape in this file calls the upstream API, so `?fresh=1` cannot buy a refresh
 * however many times it is sent. The parameter is gone rather than throttled.
 *
 * The previous design fetched live behind a 30-minute edge cache, which meant a
 * caller who could vary the cache key could spend our quota at will. Deleting
 * the fetch path removes the class of bug instead of guarding against it.
 */
let indexMemo: { at: number; payload: SnapshotIndex } | null = null;
const SNAPSHOT_MEMO_MS = 300_000;

interface SnapshotIndex {
  generated_at: string;
  /**
   * Per-vertical counts. Optional because `rebuild-index.mjs` recomputes the
   * index from the shards alone and never sees the fetch-time tallies; when it
   * is missing we derive the same numbers from `boards`.
   */
  categories?: Record<string, { count: number; ok: number; shards: number }>;
  /** hashid -> "category:shard". */
  boards: Record<string, string>;
}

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

/** Recount a vertical straight from the hashid -> "cat:shard" map. */
function deriveCategoryMeta(index: SnapshotIndex, category: string): { count: number; ok: number; shards: number } | undefined {
  let count = 0;
  let shards = 0;
  for (const where of Object.values(index.boards)) {
    const [cat, shard] = where.split(":");
    if (cat !== category) continue;
    count += 1;
    const n = Number.parseInt(shard ?? "0", 10);
    if (Number.isFinite(n)) shards = Math.max(shards, n + 1);
  }
  // `ok` is unknown after a rebuild; report every counted board as ok so the
  // response never claims fewer live boards than it actually serves.
  return count === 0 ? undefined : { count, ok: count, shards };
}

/**
 * Add the boards we own to a tophub catalogue.
 *
 * The published catalogue only knows about tophub's own boards, so anything we
 * scrape ourselves (rebang) or watch via webhook is reachable but unlisted —
 * invisible to anyone browsing. Names are read from the shard rather than
 * hardcoded so a rename in the scraper does not leave a stale label here.
 */
async function spliceBoardMeta(
  env: Env,
  base: Array<Record<string, unknown>>,
  index: SnapshotIndex,
): Promise<Array<Record<string, unknown>>> {
  const out = base.slice();
  const pos = new Map(out.map((b, i) => [String(b.hashid), i]));

  const wanted = Object.entries(index.boards)
    .filter(([, where]) => {
      const cat = where.split(":")[0];
      // Keep our own boards even when tophub lists them: the listing is stale
      // (that is why we scrape them ourselves) and its category points at the
      // dead vertical, so a caller filtering by "shopping" would get 拼多多 with
      // no data behind it while "rebang" got nothing at all.
      return cat === "rebang" || cat === "watch";
    })
    .map(([hashid]) => hashid);
  if (!wanted.length) return out;

  // Read through the merge rather than each shard by its storage path. A board
  // can sit in both shards with different tags (Xiaohongshu does), and picking
  // whichever the index points at made this endpoint disagree with
  // /v1/categories about the same board's vertical.
  const byHashid = new Map((await mergedBoards(env)).map((b) => [b.hashid, b]));
  for (const hashid of wanted) {
    const board = byHashid.get(hashid);
    const meta = {
      hashid,
      name: board?.name ?? hashid,
      display: board?.display ?? "热榜",
      domain: board?.domain ?? "",
      cid: "-1",
      // Same rule as /v1/categories: primary vertical comes from the shard's
      // tags, so the two endpoints cannot drift apart.
      category: board ? boardGroups(board)[0] : "general",
    };
    const at = pos.get(hashid);
    if (at === undefined) {
      pos.set(hashid, out.length);
      out.push(meta);
    } else {
      out[at] = { ...out[at], ...meta };
    }
  }
  return out;
}

interface SnapshotBoard {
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
}

/** What tophub POSTs to /webhook/tophub, plus the arrival stamp we add. */
interface WebhookBoard {
  hashid: string;
  name: string;
  display: string;
  domain: string;
  items: RawItem[];
  received_at?: string;
}

interface ShardPayload {
  category: string;
  shard: number;
  generated_at: string;boards: SnapshotBoard[];
}

async function readIndex(env: Env): Promise<SnapshotIndex | null> {
  if (indexMemo && Date.now() - indexMemo.at < SNAPSHOT_MEMO_MS) return indexMemo.payload;
  const raw = (await env.BRIEFS?.get("snapshot:index", "json")) as SnapshotIndex | null;
  if (!raw || !raw.boards) return null;
  indexMemo = { at: Date.now(), payload: raw };
  return raw;
}

const shardMemo = new Map<string, { at: number; data: ShardPayload }>();

async function readShard(env: Env, key: string): Promise<ShardPayload | null> {
  const hit = shardMemo.get(key);
  if (hit && Date.now() - hit.at < SNAPSHOT_MEMO_MS) return hit.data;
  const raw = (await env.BRIEFS?.get(key, "json")) as ShardPayload | null;
  if (!raw) return null;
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
    if (b.error || seen.has(b.hashid)) continue;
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
// tophub pushes one board per update as a POST, billed 1u per push upstream no
// matter what we answer. A 404 makes them retry three more times, so the only
// correct first move is to answer 2xx immediately and do the work afterwards.
//
// Storage is the Cache API, not KV: the free KV tier allows 1,000 writes a day
// and forty boards updated hourly already spend that. Cache API writes have no
// such quota. The trade-off is per-POP granularity — a miss falls back to the
// snapshot, which is exactly the right degradation.

const WEBHOOK_PATH = "/webhook/tophub";

function webhookCacheKey(hashid: string): Request {
  // The URL is only a key; nothing is ever routed here. The version segment
  // retires earlier writes wholesale — Pop-local, instant, no delete needed.
  // Bumped to v2 after smoke-test payloads proved unremovable by `purge`:
  // Cache API is per-POP, so a delete only lands on the datacenter that
  // answered it while reads elsewhere still hit the stale copy.
  return new Request(`https://api.hotlens.ai/__wb/v2/${hashid}`, { method: "GET" });
}

async function readWebhookBoard(hashid: string): Promise<WebhookBoard | null> {
  try {
    const hit = await caches.default.match(webhookCacheKey(hashid));
    if (!hit) return null;
    return (await hit.json()) as WebhookBoard;
  } catch {
    return null;
  }
}

/** Rolled-up delivery ledger, one KV key per day. */
interface WebhookStats {
  date: string;
  total: number;
  boards: Record<string, { name: string; hits: number; last: string }>;
}

/**
 * Count one delivery into today's ledger.
 *
 * KV allows 1,000 writes a day on the free plan and this is one read plus one
 * write per push. Forty boards updating twenty times a day lands at ~800, so
 * it fits — barely. Every failure path here is swallowed: a lost counter must
 * never turn into a lost delivery, because upstream already charged for it.
 */
async function bumpWebhookStats(env: Env, hashid: string, name: string): Promise<void> {
  if (!env.BRIEFS) return;
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const key = `wh:stats:${date}`;
  try {
    const cur =
      ((await env.BRIEFS.get(key, "json").catch(() => null)) as WebhookStats | null) ?? {
        date,
        total: 0,
        boards: {},
      };
    cur.total += 1;
    const b = cur.boards[hashid] ?? { name, hits: 0, last: "" };
    b.hits += 1;
    b.last = now.toISOString();
    if (name) b.name = name;
    cur.boards[hashid] = b;
    await env.BRIEFS.put(key, JSON.stringify(cur), { expirationTtl: 60 * 60 * 24 * 60 });
  } catch {
    // Best effort.
  }
}

async function handleTophubWebhook(
  request: Request,
  env: Env,
  ctx: { waitUntil(p: Promise<unknown>): void },
): Promise<Response> {
  const raw = await request.text().catch(() => "");
  let body: WebhookBoard;
  try {
    body = JSON.parse(raw) as WebhookBoard;
  } catch {
    // Still 200: a malformed body means the payload is not ours to keep, but a
    // 4xx/5xx would trigger retries that cost 1u each and deliver nothing.
    return json({ ok: true, stored: false, msg: "Body was not JSON." });
  }

  const hashid = body?.hashid;
  if (!hashid || !Array.isArray(body?.items)) {
    return json({ ok: true, stored: false, msg: "Missing hashid or items." });
  }

  // Logged before the dedupe check on purpose: tophub bills this delivery
  // whether or not the content changed, so the ledger must count it too.
  try {
    env.WH_METRICS?.writeDataPoint({
      blobs: [hashid, body.name ?? "", body.domain ?? "", String(body.display ?? "")],
      doubles: [1, body.items.length, Date.now()],
      indexes: [],
    });
  } catch {
    // Analytics is best-effort; never fail a delivery over it.
  }

  ctx.waitUntil(
    (async () => {
      try {
        await bumpWebhookStats(env, hashid, body.name ?? "");
      } catch {
        // Never propagate.
      }
    })(),
  );

  ctx.waitUntil(
    (async () => {
      try {
        const key = webhookCacheKey(hashid);
        const prev = await caches.default.match(key);
        if (prev) {
          const old = (await prev.json().catch(() => null)) as WebhookBoard | null;
          const unchanged =
            old?.items?.length === body.items.length &&
            old?.items?.[0]?.title === body.items[0]?.title &&
            old?.items?.[old.items.length - 1]?.title === body.items[body.items.length - 1]?.title;
          if (unchanged) return; // Same board, skip the rewrite.
        }
        const payload: WebhookBoard = {
          hashid,
          name: body.name,
          display: body.display,
          domain: body.domain,
          items: body.items,
          received_at: new Date().toISOString(),
        };
        await caches.default.put(
          key,
          new Response(JSON.stringify(payload), {
            headers: { "content-type": "application/json; charset=utf-8", "cache-control": "max-age=86400" },
          }),
        );
      } catch {
        // Swallowed on purpose: the response is already sent.
      }
    })(),
  );

  return json({ ok: true, stored: true, hashid });
}

async function serveFromSnapshot(env: Env, hashid: string, limit: number): Promise<Response> {
  // Freshest wins: a webhook delivery for this board beats the periodic scan.
  const live = await readWebhookBoard(hashid);
  if (live && live.items?.length) {
    const items = live.items.slice(0, limit);
    return json(
      {
        data: {
          hashid: live.hashid,
          name: live.name,
          display: live.display,
          domain: live.domain,
          category: "realtime",
          items,
        },
        source: "webhook",
        generated_at: live.received_at,
        snapshot_age_minutes: Math.max(0, Math.round((Date.now() - Date.parse(live.received_at)) / 60_000)),
        count: items.length,
      },
      200,
    );
  }

  const index = await readIndex(env);
  if (!index) return json(NO_SNAPSHOT, 503);

  const where = index.boards[hashid];
  if (!where) {
    return json(
      {
        error: true,
        status: 404,
        msg: `${hashid} is not in the catalogue. Call GET /v1/catalogue for the full list, or GET /v1/categories for the curated set.`,
      },
      404,
    );
  }

  const shard = await readShard(env, `snapshot:${where}`);
  const board = shard?.boards.find((b) => b.hashid === hashid);
  if (!shard || !board) {
    return json(
      { error: true, status: 503, msg: `${hashid} is indexed but absent from its shard; the snapshot is mid-write. Retry shortly.` },
      503,
    );
  }
  if (board.error) {
    return json(
      { error: true, status: 502, msg: `This board could not be fetched for the current snapshot: ${board.error}`, hashid, generated_at: shard.generated_at },
      502,
    );
  }

  const items = board.items.slice(0, limit);
  return json(
    {
      data: {
        hashid: board.hashid,
        name: board.name,
        display: board.display,
        domain: board.domain,
        category: board.group ?? shard.category,
        groups: board.groups ?? [board.group ?? shard.category],
        items,
      },
      source: "snapshot",
      generated_at: shard.generated_at,
      snapshot_age_minutes: Math.max(0, Math.round((Date.now() - Date.parse(shard.generated_at)) / 60_000)),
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
async function serveCategorySnapshot(env: Env, category: string, maxBoards: number): Promise<Response> {
  const canonical = CATEGORY_ALIASES[category] ?? category;
  const boards = await mergedBoards(env);
  if (!boards.length) return json(NO_SNAPSHOT, 503);

  // A board with tags answers to every one of them: `?category=tech` must find
  // WeChat's tech stories even though WeChat's primary vertical is `general`.
  const pool = boards.filter((b) => boardGroups(b).includes(canonical));
  if (!pool.length) {
    return json(
      {
        error: true,
        status: 404,
        msg: `No board in the ${canonical} vertical. The service covers ${boards.length} curated boards; GET /v1/categories lists them all.`,
      },
      404,
    );
  }

  return json(
    {
      data: {
        category: canonical,
        // Both shards carry their own stamp; the response is a merge of them, so
        // report the newer one rather than whichever happened to be read last.
        generated_at: (
          await readShard(env, WATCH_SHARD_KEY)
        )?.generated_at ?? new Date().toISOString(),
        attempted: pool.length,
        ok: pool.filter((b) => !b.error).length,
        returned: Math.min(maxBoards, pool.length),
        boards: pool.slice(0, maxBoards),
      },
    },
    200,
    { "cache-control": "public, max-age=300" },
  );
}

/**
 * Every board in the service, grouped by vertical.
 *
 * Read from the live shard rather than a hardcoded allowlist: the allowlist
 * drifted from reality twice (it still claimed 26 boards when the service had
 * grown to hundreds, and then again when it shrank back).
 */
async function categoriesPayload(env: Env): Promise<Response> {
  const watch = await readShard(env, WATCH_SHARD_KEY);
  // The rebang shard is a separate write path (a scraper, not a webhook), so it
  // has to be merged in explicitly. Before this, Xiaohongshu and Pinduoduo were
  // reachable by hashid but invisible to anyone browsing the categories list.
  const rebang = await readShard(env, REBANG_SHARD_KEY);
  // Xiaohongshu and Pinduoduo exist in both shards: the watchlist still lists
  // them (they were subscribed before the scraper took over), so listing both
  // would show the same board twice — and the watch copy is the dead one.
  // Scraped wins; first writer wins, so rebang goes first.
  const seen = new Set<string>();
  const boards: SnapshotBoard[] = [];
  for (const b of [...(rebang?.boards ?? []), ...(watch?.boards ?? [])]) {
    if (b.error || seen.has(b.hashid)) continue;
    seen.add(b.hashid);
    boards.push(b);
  }
  if (!boards.length) return json(NO_SNAPSHOT, 503);

  const grouped: Record<string, { en: string; zh: string; boards: Array<{ hashid: string; name: string; display: string; domain: string; primary: string; groups: string[] }> }> = {};
  for (const board of boards) {
    // A tagged board is listed under every vertical it belongs to, with
    // `primary` marking where it truly belongs. That keeps the list useful for
    // browsing ("what's in tech") without pretending WeChat only does tech.
    const groups = boardGroups(board);
    const primary = groups[0];
    for (const key of groups) {
      const bucket = (grouped[key] ??= {
        en: CATEGORY_LABELS[key as keyof typeof CATEGORY_LABELS]?.en ?? key,
        zh: CATEGORY_LABELS[key as keyof typeof CATEGORY_LABELS]?.zh ?? key,
        boards: [],
      });
      // `groups` ships with each entry so a client can tell a board that is
      // *only* in shopping from one that also lives in tech. Without it the
      // repeated entries look like duplicates rather than one tagged board.
      bucket.boards.push({ hashid: board.hashid, name: board.name, display: board.display, domain: board.domain, primary, groups });
    }
  }
  const stamps = [watch?.generated_at, rebang?.generated_at].filter(Boolean).sort();
  return json(
    {
      service: "hotlens-api",
      note: "Every board this service covers. No key, no signup, no charge. Read one with GET /v1/boards/:hashid.",
      generated_at: stamps.at(-1),
      // Distinct boards, not listings: a tagged board appears under several
      // verticals, so the per-vertical counts deliberately sum to more.
      total: boards.length,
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
      { endpoint: "GET /brief", note: "Today's English reading of the boards." },
    ],
    not_available: {
      note: "These exist upstream but are not mirrored here. What we do serve is free and needs no key.",
      list: ["/search", "/hot", "/calendar/*", "/historys", "/nodes/:hashid/historys"],
    },
    caching: "Responses are served from a snapshot refreshed twice a day. `source` and `generated_at` tell you which copy you got.",
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    // Must precede the GET-only guard: tophub POSTs here, and every retry of a
    // rejected push costs another 1u on their side.
    if (url.pathname === WEBHOOK_PATH) {
      if (request.method !== "POST") {
        return json({ error: true, status: 405, msg: "Webhook accepts POST only." }, 405);
      }
      // Operator escape hatch: drop a cached board without waiting for TTL.
      // Guarded by the upstream key so it is not a public write.
      const purge = url.searchParams.get("purge");
      if (purge) {
        const given = request.headers.get("x-purge-key") ?? "";
        if (!env.TOPHUB_KEY || given !== env.TOPHUB_KEY) {
          return json({ error: true, status: 401, msg: "Bad purge key." }, 401);
        }
        await caches.default.delete(webhookCacheKey(purge));
        return json({ ok: true, purged: purge });
      }
      return handleTophubWebhook(request, env, ctx);
    }

    if (request.method !== "GET") {
      return json({ error: true, status: 405, msg: "Only GET is supported." }, 405);
    }

    if (url.pathname === "/health") return json({ ok: true, service: "hotlens-api", boards: "see /v1/categories" });

    // Delivery ledger. `total` is also the bill: tophub charges 1u per callback.
    if (url.pathname === "/wh/stats") {
      const date = url.searchParams.get("date") ?? new Date().toISOString().slice(0, 10);
      if (!env.BRIEFS) return json({ error: true, status: 503, msg: "Store not configured." }, 503);
      const raw = ((await env.BRIEFS.get(`wh:stats:${date}`, "json").catch(() => null)) as WebhookStats | null) ?? null;
      if (!raw) {
        return json({ date, total: 0, distinct_boards: 0, cost_yuan: 0, boards: [], note: "No deliveries recorded for this date." });
      }
      const boards = Object.entries(raw.boards)
        .map(([hashid, v]) => ({ hashid, name: v.name, hits: v.hits, last: v.last }))
        .sort((a, b) => b.hits - a.hits);
      return json({
        date,
        total: raw.total,
        distinct_boards: boards.length,
        cost_yuan: Number((raw.total / 100).toFixed(2)),
        boards,
      });
    }
    if (url.pathname === "/" || url.pathname === "/docs") return landing();

    // --- free tier ----------------------------------------------------------
    if (url.pathname === "/v1/categories") return categoriesPayload(env);

    /**
     * The whole catalogue in one response, pre-built.
     *
     * Serving it by walking `/nodes?p=` costs forty round trips and measured
     * 90 seconds on a cold path — a first run that looks hung. The archive job
     * writes this key once a week; this endpoint is a KV read.
     */
    if (url.pathname === "/v1/catalogue") {
      if (!env.BRIEFS) {
        return json({ error: true, status: 503, msg: "Catalogue store is not configured." }, 503);
      }
      const raw = await env.BRIEFS.get("catalogue:v1", "text").catch(() => null);
      if (!raw) {
        return json(
          {
            error: true,
            status: 503,
            msg: "Catalogue not published yet. Use /nodes?p=N (no key needed) until it is.",
          },
          503,
        );
      }
      // Narrow it to what we actually serve. The published catalogue holds
      // ~4,000 boards from upstream, most of which have no fresh data here; a
      // listing you cannot open is worse than a shorter listing.
      // Splice in the boards we own (rebang, watch) so the catalogue lists
      // everything that is actually reachable, not just tophub's own set.
      let body = raw;
      const idx = await readIndex(env);
      if (idx) {
        try {
          const parsed = JSON.parse(raw);
          const base: Array<Record<string, unknown>> = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : [];
          const merged = await spliceBoardMeta(env, base, idx);
          // Keep only what the index can serve. `idx.boards` is the watchlist,
          // so this drops every board we no longer fetch.
          const served = merged.filter((b) => idx.boards[String(b.hashid)]);
          body = JSON.stringify(Array.isArray(parsed) ? served : { ...parsed, data: served });
        } catch {
          // A malformed catalogue should still be served verbatim rather than
          // turned into a 500; the splice is an enhancement, not a requirement.
        }
      }
      return new Response(body, {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "public, max-age=3600",
          ...CORS,
        },
      });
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
          available: ["/nodes", "/nodes/:hashid", "/v1/boards/:hashid", "/v1/snapshot/:category", "/v1/catalogue", "/v1/categories", "/brief"],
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
  const generatedAt = String(payload.generated_at ?? board.generated_at ?? new Date().toISOString());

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
        latest_update_timestamp: Math.floor(Date.parse(generatedAt) / 1000) || Math.floor(Date.now() / 1000),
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
async function serveNodesPage(env: Env, url: URL): Promise<Response> {
  const raw = await env.BRIEFS?.get("catalogue:v1", "text").catch(() => null);
  if (!raw) return json({ error: true, data: null, status: 503, msg: "Catalogue not published yet." }, 200);

  let base: Array<Record<string, unknown>>;
  try {
    const parsed = JSON.parse(raw);
    base = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : [];
  } catch {
    return json({ error: true, data: null, status: 500, msg: "Catalogue is not valid JSON." }, 200);
  }

  // The rebang and watch boards are ours, not tophub's, so they are absent from
  // the published catalogue. Splice them in: reachable-but-unlisted is exactly
  // the kind of gap that makes a catalogue useless for discovery.
  const index = await readIndex(env);
  const all = index ? await spliceBoardMeta(env, base, index) : base;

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
      if (url.pathname === "/brief") {
        const found = await latestBrief(env);
        if (!found) {
          return json(
            { error: true, status: 404, msg: "No brief yet. The first one is written shortly after 09:10 China time." },
            404,
          );
        }
        return publicBrief(found.day, found.age > 0 ? { age_days: found.age } : {});
      }

      const requested = url.pathname.slice("/brief/".length);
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
  },
};
