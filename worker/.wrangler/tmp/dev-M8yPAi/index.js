var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/index.ts
var UPSTREAM = "https://api.tophubdata.com";
var RULES = [
  {
    name: "GET /nodes",
    match: /* @__PURE__ */ __name((p) => p === "/nodes", "match"),
    // The catalogue moves slowly and is free upstream: a week is generous and
    // saves the caller 40 requests every time their process restarts.
    cacheTtl: 604800,
    note: "All boards, paged 100 at a time. Free upstream."
  },
  {
    name: "GET /nodes/:hashid",
    match: /* @__PURE__ */ __name((p) => /^\/nodes\/[A-Za-z0-9]+$/.test(p), "match"),
    // A hot board is stale within minutes, so a short cache only absorbs
    // bursts from one caller rather than serving the world day-old rankings.
    cacheTtl: 300,
    note: "One board, latest items. One credit per uncached fetch."
  },
  {
    name: "GET /nodes/:hashid/historys",
    match: /* @__PURE__ */ __name((p) => /^\/nodes\/[A-Za-z0-9]+\/historys$/.test(p), "match"),
    // Past days never change.
    cacheTtl: 604800,
    note: "One board for a past date. Cached forever, because history does not move."
  },
  {
    name: "GET /search",
    match: /* @__PURE__ */ __name((p) => p === "/search", "match"),
    cacheTtl: 0,
    note: "Cross-board search. Never cached: the query space is unbounded."
  },
  {
    name: "GET /hot",
    match: /* @__PURE__ */ __name((p) => p === "/hot", "match"),
    cacheTtl: 3600,
    note: "Top 100 across boards for a date."
  },
  {
    name: "GET /calendar/events",
    match: /* @__PURE__ */ __name((p) => p === "/calendar/events", "match"),
    cacheTtl: 86400,
    note: "Event calendar."
  }
];
var CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "Authorization, Content-Type",
  "access-control-max-age": "86400"
};
function json(payload, status = 200, extra = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...CORS, ...extra }
  });
}
__name(json, "json");
async function cacheKeyFor(url, authorization) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(authorization));
  const fingerprint = [...new Uint8Array(digest)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
  const synthetic = `https://cache.hotlens.internal/${fingerprint}?u=${encodeURIComponent(url)}`;
  return new Request(synthetic, { method: "GET" });
}
__name(cacheKeyFor, "cacheKeyFor");
function landing() {
  const endpoints = RULES.map((r) => ({
    endpoint: r.name,
    cache_seconds: r.cacheTtl,
    note: r.note
  }));
  return json({
    service: "hotlens-api",
    purpose: "Same API as api.tophubdata.com, different domain.",
    usage: "Send the same request you would send upstream, with your own Authorization header.",
    example: "curl 'https://api.hotlens.ai/nodes?p=1' -H 'Authorization: YOUR_KEY'",
    upstream_reference: "https://www.tophubdata.com/documentation.md",
    billing: "Your key is forwarded unchanged. Credits are spent from your own balance.",
    endpoints
  });
}
__name(landing, "landing");
var src_default = {
  async fetch(request, _env, ctx) {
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
          msg: `No such endpoint: ${url.pathname}. Known endpoints are listed at /.`
        },
        404
      );
    }
    const authorization = request.headers.get("Authorization");
    if (!authorization) {
      return json(
        {
          error: true,
          status: 100201,
          msg: "Missing Authorization header. Send your own tophubdata key."
        },
        200
      );
    }
    const upstreamUrl = new URL(url.pathname + url.search, UPSTREAM);
    const cache = caches.default;
    if (rule.cacheTtl > 0) {
      const hit = await cache.match(await cacheKeyFor(upstreamUrl.toString(), authorization));
      if (hit) {
        const body2 = await hit.text();
        return new Response(body2, {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "x-hotlens-cache": "hit",
            ...CORS
          }
        });
      }
    }
    let upstream;
    try {
      upstream = await fetch(upstreamUrl.toString(), {
        headers: { Authorization: authorization },
        // Never let Cloudflare's own edge cache sit in front of this decision.
        cf: { cacheTtl: 0, cacheEverything: false }
      });
    } catch (err) {
      return json(
        {
          error: true,
          status: 502,
          msg: `Upstream unreachable: ${err instanceof Error ? err.message : String(err)}`
        },
        502
      );
    }
    const body = await upstream.text();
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
          "cache-control": `max-age=${rule.cacheTtl}`
        }
      });
      ctx.waitUntil(cache.put(await cacheKeyFor(upstreamUrl.toString(), authorization), toCache));
    }
    return new Response(body, {
      status: upstream.status,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "x-hotlens-cache": refused ? "bypass" : "miss",
        ...CORS
      }
    });
  }
};

// ../../../../Library/Application Support/Doubao/sandbox_runtime/.cache/node/npm-cache/_npx/d77349f55c2be1c0/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../../../../Library/Application Support/Doubao/sandbox_runtime/.cache/node/npm-cache/_npx/d77349f55c2be1c0/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-ib2Zfz/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = src_default;

// ../../../../Library/Application Support/Doubao/sandbox_runtime/.cache/node/npm-cache/_npx/d77349f55c2be1c0/node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-ib2Zfz/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=index.js.map
