/**
 * api.hotlens.ai — the same API as api.tophubdata.com, on a different domain,
 * plus an English layer the upstream does not have.
 *
 * Two independent things live here:
 *
 * 1. A transparent proxy. Paths, parameters, fields and error codes are the
 *    upstream ones, so existing code changes one string. The caller's own key
 *    is forwarded untouched; this Worker holds no credential.
 *
 * 2. An English reading of the day. Built offline (one batch per board, once a
 *    day) and stored in KV, because translating on demand would put a model
 *    bill behind a public endpoint with no way to cap it.
 */

const UPSTREAM = "https://api.tophubdata.com";

/** Board hashids whose translated version is published at /brief. */
const BRIEF_HASHIDS: Record<string, string> = {
  KqndgxeLl9: "weibo",
  DpQvNABoNE: "douyin",
  Jb0vmloB1G: "baidu",
  mproPpoq6O: "zhihu",
  "74KvxwokxM": "bilibili",
};

interface Env {
  BRIEFS?: {
    get(key: string, type: "json"): Promise<unknown>;
  };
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
    // The catalogue moves slowly and is free upstream: a week is generous and
    // saves the caller 40 requests every time their process restarts.
    cacheTtl: 604800,
    note: "All boards, paged 100 at a time. Free upstream.",
  },
  {
    name: "GET /nodes/:hashid",
    match: (p) => /^\/nodes\/[A-Za-z0-9]+$/.test(p),
    // A hot board is stale within minutes, so a short cache only absorbs bursts
    // from one caller rather than serving the world day-old rankings.
    cacheTtl: 300,
    note: "One board, latest items. One credit per uncached fetch. Add ?lang=en for the translated version.",
  },
  {
    name: "GET /nodes/:hashid/historys",
    match: (p) => /^\/nodes\/[A-Za-z0-9]+\/historys$/.test(p),
    // Past days never change.
    cacheTtl: 604800,
    note: "One board for a past date.",
  },
  {
    name: "GET /search",
    match: (p) => p === "/search",
    cacheTtl: 0,
    note: "Cross-board search. Never cached: the query space is unbounded.",
  },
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

/** The brief is dated in Beijing time, matching how the archive is written. */
function todayShanghai(): string {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function daysAgoShanghai(n: number): string {
  return new Date(Date.now() - n * 86400 * 1000 + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * The newest brief available, falling back a few days.
 *
 * Asking only for today leaves a nine-hour hole: the brief is written at 09:10
 * China time, so every request between midnight and then would 404 — during
 * exactly the hours an American or European reader is awake. Serving
 * yesterday's brief with the date attached is honest; returning nothing is not.
 */
async function latestBrief(env: Env, maxAgeDays = 4): Promise<{ day: BriefDay; age: number } | null> {
  for (let age = 0; age < maxAgeDays; age += 1) {
    const day = await loadBrief(env, daysAgoShanghai(age));
    if (day) return { day, age };
  }
  return null;
}

/**
 * The cache key must include the caller's key, not just the URL.
 *
 * Without it, one caller with a valid key fills the cache and every later
 * caller reads it without ever presenting one. The fingerprint goes in the
 * path, never a fragment: Request serialisation drops fragments, which
 * silently collapses every caller onto one entry. Measured before the fix: a
 * bogus key got a cache hit with 100 boards.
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

/**
 * English-only view of a day.
 *
 * Deliberately drops the Chinese originals: what is published here is our
 * reading of the day, not a redistribution of upstream content. The `?lang=en`
 * form on /nodes/:hashid does carry the originals, because that response is
 * upstream data the caller already holds a key for.
 */
function publicBrief(day: BriefDay): Response {
  return json(
    {
      date: day.date,
      generated_at: day.generated_at,
      model: day.model,
      note: "English reading of the day's boards. The Chinese originals come from /nodes/:hashid, with your own key.",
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

function landing(): Response {
  return json({
    service: "hotlens-api",
    purpose: "Same API as api.tophubdata.com, different domain, plus an English reading of the day.",
    usage: "Send the same request you would send upstream, with your own Authorization header.",
    example: "curl 'https://api.hotlens.ai/nodes?p=1' -H 'Authorization: YOUR_KEY'",
    upstream_reference: "https://www.tophubdata.com/documentation.md",
    billing: "Your key is forwarded unchanged. Credits are spent from your own balance.",
    additions: {
      "GET /brief": "Today's English brief. No key needed. English only.",
      "GET /brief/:date": "The English brief for a past date.",
      "GET /nodes/:hashid?lang=en": "Upstream data with an `en` block attached, when a brief exists for today.",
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

    if (url.pathname === "/health") return json({ ok: true, upstream: UPSTREAM });
    if (url.pathname === "/" || url.pathname === "/docs") return landing();

    // --- English brief -----------------------------------------------------
    if (url.pathname === "/brief" || url.pathname.startsWith("/brief/")) {
      // No date means "the newest one", not "today's": see latestBrief.
      if (url.pathname === "/brief") {
        const found = await latestBrief(env);
        if (!found) {
          return json(
            {
              error: true,
              status: 404,
              msg: "No brief yet. The first one is written shortly after 09:10 China time.",
            },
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

    const authorization = request.headers.get("Authorization");
    if (!authorization) {
      // Mirrors the upstream error shape rather than inventing a new one, so a
      // client that already handles code 100201 keeps working.
      return json({ error: true, status: 100201, msg: "Missing Authorization header. Send your own tophubdata key." }, 200);
    }

    const upstreamUrl = new URL(url.pathname + url.search, UPSTREAM);
    // lang is ours, not the upstream's: strip it before forwarding.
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

      // A refusal still arrives as HTTP 200 with error:true. Caching it would
      // pin a bad key or an empty balance in place for a week.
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

    // Attach the English reading without touching the upstream shape: a client
    // that never asks for lang=en sees an unchanged response.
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
