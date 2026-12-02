/**
 * A drop-in compatible endpoint for api.tophubdata.com.
 *
 * Same paths, same query parameters, same response shape. The only thing a
 * caller changes is the domain, which is the entire point: existing code that
 * reads the upstream docs keeps working, and anything we add later is an
 * opt-in parameter rather than a new API to learn.
 *
 * The caller's own key is forwarded untouched, so every request is billed to
 * whoever made it. This Worker holds no credential and grants no access it
 * would not have granted itself.
 */

const UPSTREAM = "https://api.tophubdata.com";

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
    // A hot board is stale within minutes, so a short cache only absorbs
    // bursts from one caller rather than serving the world day-old rankings.
    cacheTtl: 300,
    note: "One board, latest items. One credit per uncached fetch.",
  },
  {
    name: "GET /nodes/:hashid/historys",
    match: (p) => /^\/nodes\/[A-Za-z0-9]+\/historys$/.test(p),
    // Past days never change.
    cacheTtl: 604800,
    note: "One board for a past date. Cached forever, because history does not move.",
  },
  {
    name: "GET /search",
    match: (p) => p === "/search",
    cacheTtl: 0,
    note: "Cross-board search. Never cached: the query space is unbounded.",
  },
  {
    name: "GET /hot",
    match: (p) => p === "/hot",
    cacheTtl: 3600,
    note: "Top 100 across boards for a date.",
  },
  {
    name: "GET /calendar/events",
    match: (p) => p === "/calendar/events",
    cacheTtl: 86400,
    note: "Event calendar.",
  },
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

/**
 * The cache key must include the caller's key, not just the URL.
 *
 * Without it, one caller with a valid key fills the cache and every later
 * caller reads it without ever presenting one. That would turn "register and
 * get a key" into an optional formality, and hand out paid boards for free.
 */
async function cacheKeyFor(url: string, authorization: string): Promise<Request> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(authorization));
  const fingerprint = [...new Uint8Array(digest)]
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  // The fingerprint must live in the path, not a fragment: Request serialisation
  // drops the fragment, which silently collapses every caller onto one cache
  // entry and hands paid boards to anyone who asks. Measured: a bogus key got a
  // hit with 100 boards before this was fixed.
  const synthetic = `https://cache.hotlens.internal/${fingerprint}?u=${encodeURIComponent(url)}`;
  return new Request(synthetic, { method: "GET" });
}

function landing(): Response {
  const endpoints = RULES.map((r) => ({
    endpoint: r.name,
    cache_seconds: r.cacheTtl,
    note: r.note,
  }));
  return json({
    service: "hotlens-api",
    purpose: "Same API as api.tophubdata.com, different domain.",
    usage: "Send the same request you would send upstream, with your own Authorization header.",
    example: "curl 'https://api.hotlens.ai/nodes?p=1' -H 'Authorization: YOUR_KEY'",
    upstream_reference: "https://www.tophubdata.com/documentation.md",
    billing: "Your key is forwarded unchanged. Credits are spent from your own balance.",
    endpoints,
  });
}

export default {
  async fetch(request: Request, _env: unknown, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    if (request.method !== "GET") {
      return json({ error: true, status: 405, msg: "Only GET is supported." }, 405);
    }

    if (url.pathname === "/health") {
      return json({ ok: true, upstream: UPSTREAM });
    }
    if (url.pathname === "/" || url.pathname === "/docs") {
      return landing();
    }

    const rule = RULES.find((r) => r.match(url.pathname));
    if (!rule) {
      return json(
        {
          error: true,
          status: 404,
          msg: `No such endpoint: ${url.pathname}. Known endpoints are listed at /.`,
        },
        404,
      );
    }

    const authorization = request.headers.get("Authorization");
    if (!authorization) {
      // Mirrors the upstream error shape rather than inventing a new one, so a
      // client that already handles code 100201 keeps working.
      return json(
        {
          error: true,
          status: 100201,
          msg: "Missing Authorization header. Send your own tophubdata key.",
        },
        200,
      );
    }

    const upstreamUrl = new URL(url.pathname + url.search, UPSTREAM);
    const cache = caches.default;

    if (rule.cacheTtl > 0) {
      const hit = await cache.match(await cacheKeyFor(upstreamUrl.toString(), authorization));
      if (hit) {
        const body = await hit.text();
        return new Response(body, {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "x-hotlens-cache": "hit",
            ...CORS,
          },
        });
      }
    }

    let upstream: Response;
    try {
      upstream = await fetch(upstreamUrl.toString(), {
        headers: { Authorization: authorization },
        // Never let Cloudflare's own edge cache sit in front of this decision.
        cf: { cacheTtl: 0, cacheEverything: false },
      });
    } catch (err) {
      return json(
        {
          error: true,
          status: 502,
          msg: `Upstream unreachable: ${err instanceof Error ? err.message : String(err)}`,
        },
        502,
      );
    }

    const body = await upstream.text();

    // A refusal still arrives as HTTP 200 with error:true. Caching it would
    // pin a bad key or an empty balance in place for a week.
    let refused = true;
    try {
      refused = JSON.parse(body).error !== false;
    } catch {
      refused = true;
    }

    if (rule.cacheTtl > 0 && !refused) {
      const toCache = new Response(body, {
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": `max-age=${rule.cacheTtl}`,
        },
      });
      ctx.waitUntil(cache.put(await cacheKeyFor(upstreamUrl.toString(), authorization), toCache));
    }

    return new Response(body, {
      status: upstream.status,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "x-hotlens-cache": refused ? "bypass" : "miss",
        ...CORS,
      },
    });
  },
};
