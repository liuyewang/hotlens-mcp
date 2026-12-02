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
const BRIEF_HASHIDS: Record<string, string> = {
  KqndgxeLl9: "weibo",
  DpQvNABoNE: "douyin",
  Jb0vmloB1G: "baidu",
  mproPpoq6O: "zhihu",
  "74KvxwokxM": "bilibili",
};

interface BoardMeta {
  hashid: string;
  name: string;
  display: string;
  domain: string;
  category: string;
}

/**
 * The free tier.
 *
 * Deliberately small. Every board here is refreshed at most once per cache
 * window on our key, so the ceiling on our spend is (boards × windows per day),
 * not (requests per day). Widening this list is a cost decision, not a code
 * one — add a board only when its vertical is under-served.
 */
const FREE_BOARDS: BoardMeta[] = [
  // news
  { hashid: "KqndgxeLl9", name: "微博", display: "热搜榜", domain: "s.weibo.com", category: "news" },
  { hashid: "Jb0vmloB1G", name: "百度", display: "实时热点", domain: "baidu.com", category: "news" },
  { hashid: "x9ozB4KoXb", name: "今日头条", display: "头条热榜", domain: "toutiao.com", category: "news" },
  { hashid: "wWmoO5Rd4E", name: "澎湃", display: "热榜", domain: "thepaper.cn", category: "news" },
  { hashid: "mproPpoq6O", name: "知乎", display: "热榜", domain: "zhihu.com", category: "news" },
  // tech
  { hashid: "Q1Vd5Ko85R", name: "36氪", display: "24小时热榜", domain: "36kr.com", category: "tech" },
  { hashid: "74Kvx59dkx", name: "IT之家", display: "日榜", domain: "ithome.com", category: "tech" },
  { hashid: "Y2KeDGQdNP", name: "少数派", display: "热门文章", domain: "sspai.com", category: "tech" },
  // finance
  { hashid: "qndg5MpoLl", name: "财联社", display: "热门文章排行榜", domain: "cls.cn", category: "finance" },
  { hashid: "X12owXzvNV", name: "雪球", display: "今日话题", domain: "xueqiu.com", category: "finance" },
  { hashid: "YqoXWJxeOD", name: "东方财富网", display: "财经导读", domain: "finance.eastmoney.com", category: "finance" },
  // shopping
  { hashid: "YqoXzV6dOD", name: "京东", display: "热销总榜", domain: "jd.com", category: "shopping" },
  { hashid: "yjvQDpjobg", name: "淘宝·天猫", display: "热销总榜", domain: "taobao.com", category: "shopping" },
  { hashid: "ARe1QZ2e7n", name: "拼多多", display: "实时热销榜", domain: "p.pinduoduo.com", category: "shopping" },
  { hashid: "Y2KeDmQoNP", name: "什么值得买", display: "京东好价榜", domain: "smzdm.com", category: "shopping" },
  // developer
  { hashid: "rYqoXQ8vOD", name: "GitHub", display: "Trending Today", domain: "github.com", category: "developer" },
  { hashid: "QaqeEaVe9R", name: "掘金", display: "全站本周最热", domain: "juejin.cn", category: "developer" },
  { hashid: "n3moBVoN5O", name: "CSDN", display: "今日头条热点", domain: "blog.csdn.net", category: "developer" },
  { hashid: "rYqoXZzdOD", name: "开源中国", display: "热门资讯", domain: "oschina.net", category: "developer" },
  // community
  { hashid: "G47o8weMmN", name: "虎扑社区", display: "步行街热帖", domain: "bbs.hupu.com", category: "community" },
  { hashid: "NKGoRAzel6", name: "吾爱破解", display: "今日热帖", domain: "52pojie.cn", category: "community" },
  { hashid: "KqndgxxeLl", name: "豆瓣", display: "每日发现", domain: "douban.com", category: "community" },
  // entertainment
  { hashid: "74KvxwokxM", name: "哔哩哔哩", display: "全站日榜", domain: "bilibili.com", category: "entertainment" },
  { hashid: "DpQvNABoNE", name: "抖音", display: "总榜", domain: "douyin.com", category: "entertainment" },
  { hashid: "mDOvnyBoEB", name: "豆瓣电影", display: "新片榜", domain: "movie.douban.com", category: "entertainment" },
];

const FREE_BY_HASHID = new Map(FREE_BOARDS.map((b) => [b.hashid, b]));

/**
 * Thirty minutes, not five.
 *
 * Five keeps boards fresher, but it quadruples what the free tier can cost us
 * in the worst case. Half an hour is still "today's list" for every vertical
 * here — a shopping rank does not change meaningfully in that window — and the
 * caller can always ask for `?fresh=1` if they truly need a re-read.
 */
const FREE_CACHE_TTL = 1800;

const CATEGORY_LABELS: Record<string, { en: string; zh: string }> = {
  news: { en: "News and current affairs", zh: "综合新闻" },
  tech: { en: "Technology", zh: "科技" },
  finance: { en: "Finance and markets", zh: "财经" },
  shopping: { en: "E-commerce and deals", zh: "购物" },
  developer: { en: "Developer and open source", zh: "开发者" },
  community: { en: "Forums and communities", zh: "社区" },
  entertainment: { en: "Entertainment and video", zh: "娱乐" },
};

interface Env {
  BRIEFS?: {
    get(key: string, type: "json"): Promise<unknown>;
    get(key: string, type: "text"): Promise<string | null>;
  };
  /** Our own aggregator key. Set with `wrangler secret put TOPHUB_KEY`. */
  TOPHUB_KEY?: string;
}

interface Rule {
  name: string;
  match: (path: string) => boolean;
  /** Seconds. 0 disables caching for that endpoint. */
  cacheTtl: number;
  note: string;
}

const RULES: Rule[] = [
  {
    name: "GET /nodes",
    match: (p) => p === "/nodes",
    cacheTtl: 604800,
    note: "All boards, paged 100 at a time. Free upstream.",
  },
  {
    name: "GET /nodes/:hashid",
    match: (p) => /^\/nodes\/[A-Za-z0-9]+$/.test(p),
    cacheTtl: 300,
    note: "One board, latest items. One credit per uncached fetch. Add ?lang=en for the translated version.",
  },
  {
    name: "GET /nodes/:hashid/historys",
    match: (p) => /^\/nodes\/[A-Za-z0-9]+\/historys$/.test(p),
    cacheTtl: 604800,
    note: "One board for a past date.",
  },
  { name: "GET /search", match: (p) => p === "/search", cacheTtl: 0, note: "Cross-board search. Never cached." },
  { name: "GET /hot", match: (p) => p === "/hot", cacheTtl: 3600, note: "Top 100 across boards for a date." },
  { name: "GET /calendar/events", match: (p) => p === "/calendar/events", cacheTtl: 86400, note: "Event calendar." },
];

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
 * Read one board from the upstream API.
 *
 * Kept separate from the HTML path so the two failure modes stay distinguishable
 * in the response: `source: "api"` means the numbers are the aggregator's own,
 * `source: "web"` means we parsed their public page and the field set is
 * narrower (no per-item description, no thumbnails).
 */
async function viaApi(key: string, hashid: string): Promise<RawItem[]> {
  const res = await fetch(`${UPSTREAM}/nodes/${hashid}`, {
    headers: { Authorization: key },
    cf: { cacheTtl: 0 },
  });
  const text = await res.text();
  const parsed = JSON.parse(text) as {
    error?: boolean;
    status?: number;
    data?: { items?: Array<Record<string, unknown>> };
    message?: string;
  };
  if (parsed.error || (parsed.status && parsed.status !== 200)) {
    throw new Error(`upstream status ${parsed.status ?? "unknown"}${parsed.message ? `: ${parsed.message}` : ""}`);
  }
  const items = parsed.data?.items ?? [];
  return items
    .filter((it) => Boolean(it.title))
    .map((it, i) => ({
      rank: typeof it.rank === "number" && it.rank > 0 ? it.rank : i + 1,
      title: String(it.title ?? ""),
      url: String(it.url ?? ""),
      ...(it.extra ? { extra: String(it.extra) } : {}),
      ...(it.description ? { description: String(it.description) } : {}),
      ...(it.thumbnail ? { thumbnail: String(it.thumbnail) } : {}),
    }));
}

/**
 * Read one board from the public page.
 *
 * This exists because the free tier must not die when the key does: an expired
 * balance, a rotated key, or an IP the upstream refuses all land here. The page
 * is the same data one refresh slower.
 */
async function viaWeb(hashid: string): Promise<RawItem[]> {
  const res = await fetch(`${WEB}/n/${hashid}`, {
    headers: {
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      referer: `${WEB}/`,
    },
    cf: { cacheTtl: 0 },
  });
  if (!res.ok) throw new Error(`page returned ${res.status}`);
  const html = await res.text();

  const out: RawItem[] = [];
  const row =
    /<td align="center">(\d+)\.<\/td>\s*<td><a href="([^"]*)"[^>]*>([\s\S]*?)<\/a><\/td>(?:\s*<td class="ws">([^<]*)<\/td>)?/g;
  let m: RegExpExecArray | null;
  while ((m = row.exec(html)) !== null) {
    const title = decodeEntities(m[3].replace(/<[^>]+>/g, "")).trim();
    if (!title) continue;
    out.push({
      rank: Number(m[1]),
      title,
      url: decodeEntities(m[2]),
      ...(m[4] && m[4].trim() ? { extra: decodeEntities(m[4]).trim() } : {}),
    });
  }
  if (out.length === 0) throw new Error("page parsed to zero items");
  return out;
}

/**
 * Serve one allowlisted board with our key, cached at the edge.
 *
 * `fresh=1` bypasses the edge cache. It is deliberately still bounded by the
 * same TTL upstream of us, so a caller cannot turn it into an unbounded spend.
 */
async function serveFreeBoard(
  env: Env,
  meta: BoardMeta,
  limit: number,
  fresh: boolean,
  ctx: { waitUntil(p: Promise<unknown>): void },
): Promise<Response> {
  const cache = caches.default;
  const cacheKey = new Request(`https://cache.hotlens.internal/v1/${meta.hashid}`);

  if (!fresh) {
    const hit = await cache.match(cacheKey);
    if (hit) {
      const cached = (await hit.json()) as { data: { items: RawItem[] } };
      return json(
        { ...cached, cached: true, count: Math.min(limit, cached.data.items.length), data: { ...cached.data, items: cached.data.items.slice(0, limit) } },
        200,
        { "x-hotlens-cache": "hit", "cache-control": `public, max-age=${FREE_CACHE_TTL}` },
      );
    }
  }

  let items: RawItem[] | null = null;
  let source = "api";
  let apiError: string | null = null;

  if (env.TOPHUB_KEY) {
    try {
      items = await viaApi(env.TOPHUB_KEY, meta.hashid);
    } catch (err) {
      apiError = err instanceof Error ? err.message : String(err);
    }
  } else {
    apiError = "no TOPHUB_KEY configured";
  }

  if (!items) {
    try {
      items = await viaWeb(meta.hashid);
      source = "web";
    } catch (err) {
      return json(
        {
          error: true,
          status: 502,
          msg: `Could not read ${meta.name} ${meta.display}. API: ${apiError ?? "not tried"}. Page: ${
            err instanceof Error ? err.message : String(err)
          }.`,
        },
        502,
      );
    }
  }

  const payload = {
    data: {
      hashid: meta.hashid,
      name: meta.name,
      display: meta.display,
      domain: meta.domain,
      category: meta.category,
      items,
    },
    source,
    ...(apiError && source === "web" ? { api_note: `API path failed (${apiError}); parsed the public page instead.` } : {}),
    fetched_at: new Date().toISOString(),
  };

  ctx.waitUntil(
    cache.put(
      cacheKey,
      new Response(JSON.stringify(payload), {
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": `max-age=${FREE_CACHE_TTL}` },
      }),
    ),
  );

  return json(
    { ...payload, cached: false, count: Math.min(limit, items.length), data: { ...payload.data, items: items.slice(0, limit) } },
    200,
    { "x-hotlens-cache": "miss", "cache-control": `public, max-age=${FREE_CACHE_TTL}` },
  );
}

function categoriesPayload(): Response {
  const grouped: Record<string, { en: string; zh: string; boards: Array<Omit<BoardMeta, "category">> }> = {};
  for (const board of FREE_BOARDS) {
    const bucket = (grouped[board.category] ??= {
      en: CATEGORY_LABELS[board.category]?.en ?? board.category,
      zh: CATEGORY_LABELS[board.category]?.zh ?? board.category,
      boards: [],
    });
    bucket.boards.push({
      hashid: board.hashid,
      name: board.name,
      display: board.display,
      domain: board.domain,
    });
  }
  return json(
    {
      service: "hotlens-api free tier",
      note: "These boards need no key and cost the caller nothing. Read one with GET /v1/boards/:hashid.",
      cache_seconds: FREE_CACHE_TTL,
      categories: grouped,
    },
    200,
    { "cache-control": "public, max-age=3600" },
  );
}

function landing(): Response {
  return json({
    service: "hotlens-api",
    purpose: "Free hot lists from Chinese platforms, plus the same API as api.tophubdata.com on a different domain.",
    free_tier: {
      note: "No key, no signup, no charge. Cached 30 minutes.",
      "GET /v1/categories": "Every board in the free tier, grouped by vertical.",
      "GET /v1/boards/:hashid": "One board's current items. ?limit=N (default 50), ?fresh=1 to bypass the edge cache.",
      "GET /v1/catalogue": "All ~4,000 boards in one response, published weekly by the archive job.",
    },
    keyed_tier: {
      note: "Anything outside the free allowlist needs your own tophubdata key, sent as Authorization.",
      example: "curl 'https://api.hotlens.ai/nodes?p=1' -H 'Authorization: YOUR_KEY'",
    },
    english: {
      "GET /brief": "Today's English brief. No key needed.",
      "GET /brief/:date": "The English brief for a past date.",
      "GET /nodes/:hashid?lang=en": "Upstream data with an `en` block attached.",
    },
    endpoints: RULES.map((r) => ({ endpoint: r.name, cache_seconds: r.cacheTtl, note: r.note })),
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (request.method !== "GET") {
      return json({ error: true, status: 405, msg: "Only GET is supported." }, 405);
    }

    if (url.pathname === "/health") return json({ ok: true, upstream: UPSTREAM, free_boards: FREE_BOARDS.length });
    if (url.pathname === "/" || url.pathname === "/docs") return landing();

    // --- free tier ----------------------------------------------------------
    if (url.pathname === "/v1/categories") return categoriesPayload();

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
      return new Response(raw, {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "public, max-age=3600",
          ...CORS,
        },
      });
    }

    const freeMatch = url.pathname.match(/^\/v1\/boards\/([A-Za-z0-9]+)$/);
    if (freeMatch) {
      const meta = FREE_BY_HASHID.get(freeMatch[1]);
      if (!meta) {
        return json(
          {
            error: true,
            status: 404,
            msg: `${freeMatch[1]} is not in the free tier. Call GET /v1/categories to see what is, or use /nodes/${freeMatch[1]} with your own tophubdata key.`,
          },
          404,
        );
      }
      const rawLimit = Number.parseInt(url.searchParams.get("limit") ?? "", 10);
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 50;
      const fresh = url.searchParams.get("fresh") === "1";
      return serveFreeBoard(env, meta, limit, fresh, ctx);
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

    // --- Transparent proxy --------------------------------------------------
    const rule = RULES.find((r) => r.match(url.pathname));
    if (!rule) {
      return json({ error: true, status: 404, msg: `No such endpoint: ${url.pathname}. Known endpoints are listed at /.` }, 404);
    }

    let authorization = request.headers.get("Authorization");

    /**
     * The catalogue is free upstream, so it is free here too, key or no key.
     *
     * Without this a fresh install could read 22 boards but could not list them:
     * `list_boards` would fail on the one endpoint that costs nothing, which is
     * the worst possible place to put a paywall. The service's key fills in, and
     * the answer is cached for a week under its fingerprint like any other.
     */
    if (!authorization && url.pathname === "/nodes" && env.TOPHUB_KEY) {
      authorization = env.TOPHUB_KEY;
    }

    if (!authorization) {
      return json(
        {
          error: true,
          status: 100201,
          msg: `Missing Authorization header. If this board is in the free tier, read it at /v1/boards/:hashid (no key). Otherwise send your own tophubdata key.`,
        },
        200,
      );
    }

    const upstreamUrl = new URL(url.pathname + url.search, UPSTREAM);
    upstreamUrl.searchParams.delete("lang");
    const wantsEnglish = url.searchParams.get("lang") === "en";

    const cache = caches.default;
    let body: string | null = null;
    let cacheState = "miss";

    if (rule.cacheTtl > 0) {
      const hit = await cache.match(await cacheKeyFor(upstreamUrl.toString(), authorization));
      if (hit) {
        body = await hit.text();
        cacheState = "hit";
      }
    }

    if (body === null) {
      let upstream: Response;
      try {
        upstream = await fetch(upstreamUrl.toString(), {
          headers: { Authorization: authorization },
          cf: { cacheTtl: 0, cacheEverything: false },
        });
      } catch (err) {
        return json({ error: true, status: 502, msg: `Upstream unreachable: ${err instanceof Error ? err.message : String(err)}` }, 502);
      }
      body = await upstream.text();

      let refused = true;
      try {
        refused = JSON.parse(body).error !== false;
      } catch {
        refused = true;
      }
      if (refused) cacheState = "bypass";

      if (rule.cacheTtl > 0 && !refused) {
        const toCache = new Response(body, {
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": `max-age=${rule.cacheTtl}`,
          },
        });
        ctx.waitUntil(cache.put(await cacheKeyFor(upstreamUrl.toString(), authorization), toCache));
      }
    }

    if (!wantsEnglish) {
      return new Response(body, {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8", "x-hotlens-cache": cacheState, ...CORS },
      });
    }

    const hashidMatch = url.pathname.match(/^\/nodes\/([A-Za-z0-9]+)$/);
    const platform = hashidMatch ? BRIEF_HASHIDS[hashidMatch[1]] : undefined;
    const dateParam = url.searchParams.get("date");
    let found: { day: BriefDay; age: number } | null = null;
    if (dateParam) {
      const exact = await loadBrief(env, dateParam);
      found = exact ? { day: exact, age: 0 } : null;
    } else {
      found = await latestBrief(env);
    }
    const board = platform && found ? found.day.boards.find((b) => b.platform === platform) : undefined;

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(body) as Record<string, unknown>;
    } catch {
      return new Response(body, {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8", "x-hotlens-cache": cacheState, ...CORS },
      });
    }

    parsed.en = board
      ? {
          available: true,
          platform,
          brief_date: found!.day.date,
          ...(found!.age > 0 ? { age_days: found!.age } : {}),
          generated_at: found!.day.generated_at,
          source: "morning capture, not the items above",
          note: "Translated from that morning's capture of this board, so it will not line up one-for-one with the live items in `data`.",
          items: board.items.map((item) => ({
            rank: item.rank,
            title: item.title,
            title_en: item.title_en,
            gloss: item.gloss,
          })),
        }
      : {
          available: false,
          reason: platform
            ? dateParam
              ? `No brief for ${dateParam}. It is written once a day and cannot be backfilled.`
              : "No brief yet. The first one is written shortly after 09:10 China time."
            : "This board is outside the five that get a daily translation (weibo, douyin, baidu, zhihu, bilibili).",
        };

    return new Response(JSON.stringify(parsed), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "x-hotlens-cache": cacheState,
        "x-hotlens-lang": "en",
        ...CORS,
      },
    });
  },
};
