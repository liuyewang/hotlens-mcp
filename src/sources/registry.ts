import { TtlCache } from "../cache.js";
import { loadConfig } from "../config.js";
import { AllSourcesFailedError, HotLensError, toUserMessage } from "../errors.js";
import { PLATFORM_IDS, TOPHUB_PLATFORMS, type Board, type HotItem } from "../types.js";
import { baidu } from "./baidu.js";
import { bilibili } from "./bilibili.js";
import { douyin } from "./douyin.js";
import { hackernews } from "./hackernews.js";
import { juejin } from "./juejin.js";
import { createBoardAdapter, createTophubAdapter, tophubSpecs } from "./tophub.js";
import { weibo } from "./weibo.js";
import type { SourceAdapter } from "./types.js";

/**
 * Sources that need no credentials. Always on: npx install must be useful with
 * zero configuration.
 */
const freeAdapters: SourceAdapter[] = [
  weibo,
  douyin,
  baidu,
  bilibili,
  juejin,
  hackernews,
];

/**
 * Aggregator-only platforms the service serves for free.
 *
 * The board itself is in api.hotlens.ai's allowlist, so a caller with no key
 * still gets it: the request goes out, the service pays, the answer comes back.
 * Registered unconditionally — withholding them until a key exists is exactly
 * the friction this tier removes.
 */
const FREE_TIER_SPEC_IDS = ["zhihu", "toutiao", "wechat"];

function freeTierAdapters(): SourceAdapter[] {
  return tophubSpecs.filter((s) => FREE_TIER_SPEC_IDS.includes(s.id)).map(createTophubAdapter);
}

/**
 * Boards that only the caller's own key can reach. WeChat 24h is outside the
 * service's allowlist, so an unconfigured install never spends a call it cannot
 * make and never reports a warning it cannot fix.
 */
function keyedAdapters(): SourceAdapter[] {
  if (!loadConfig().tophubKey) return [];
  return tophubSpecs.filter((s) => !FREE_TIER_SPEC_IDS.includes(s.id)).map(createTophubAdapter);
}

export function getAdapters(): SourceAdapter[] {
  return [...freeAdapters, ...freeTierAdapters(), ...keyedAdapters()];
}

/** Platforms callable right now. Shorter than PLATFORM_IDS when no key is set. */
export function availablePlatforms(): string[] {
  return getAdapters().map((a) => a.id);
}

interface CachedBoard {
  items: HotItem[];
  /** The depth this board was actually fetched at. */
  servedLimit: number;
}

let cache: TtlCache<CachedBoard> | null = null;
let failureCache: TtlCache<string> | null = null;

/**
 * How long a failed source is skipped before it is tried again.
 *
 * Not a nicety. Bilibili answers once and then returns -352 for every
 * subsequent request from the same IP for a while (measured 2026-12-02: 1 ok,
 * then 4 straight -352 in five one-second-apart calls). Without a negative
 * cache every single call pays that source's full timeout for nothing.
 */
const FAILURE_TTL_MS = 30_000;

/**
 * Soft deadline for one call.
 *
 * Sources are fanned out concurrently, so the whole call costs as much as the
 * slowest source. Hacker News is normally ~3s and occasionally never answers;
 * letting it hold the reply hostage for the full 8s makes every call feel
 * broken. Past this deadline the items we already have are returned and the
 * straggler keeps running in the background, so the next call hits a warm cache.
 */
const DEFAULT_SOFT_DEADLINE_MS = 6_000;

function softDeadlineMs(): number {
  const raw = Number.parseInt(process.env.HOTLENS_SOFT_DEADLINE_MS ?? "", 10);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_SOFT_DEADLINE_MS;
}

function withDeadline<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} did not finish within ${ms}ms`)),
      ms,
    );
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function getCache(): TtlCache<CachedBoard> {
  if (!cache) {
    cache = new TtlCache<CachedBoard>(loadConfig().cacheTtlMs);
  }
  return cache;
}

function getFailureCache(): TtlCache<string> {
  if (!failureCache) {
    failureCache = new TtlCache<string>(FAILURE_TTL_MS);
  }
  return failureCache;
}

export interface FetchOutcome {
  items: HotItem[];
  warnings: string[];
  /** Platforms that did not answer. Distinct from "answered but no match". */
  failed: string[];
  cached: boolean;
}

/** @internal exported so the cache-depth contract can be tested with a fake adapter. */
export async function fetchOne(
  adapter: SourceAdapter,
  limit: number,
  deadlineMs?: number,
): Promise<{ items: HotItem[]; fromCache: boolean }> {
  const store = getCache();
  // Keyed by source alone, not by source+limit. An agent typically asks for 20
  // and then narrows to 5; keying on limit would re-fetch every source — and
  // re-charge for every paid one — just because the slice changed.
  const key = adapter.id;
  const hit = store.get(key);
  if (hit && hit.servedLimit >= limit) {
    return { items: hit.items.slice(0, limit), fromCache: true };
  }

  const fails = getFailureCache();
  const knownFailure = fails.get(key);
  if (knownFailure) {
    throw new HotLensError("SOURCE_COOLING_DOWN", knownFailure);
  }

  const work = (async () => {
    try {
      const items = await adapter.fetch(limit);
      // Record how many items we actually hold, not how many were asked for.
      // The aggregator returns a full board whatever depth you request, so
      // storing `limit` made a later request for 30 look unsatisfied by a cache
      // that already held 50 — and paid for the same board twice.
      store.set(key, { items, servedLimit: items.length });
      return items;
    } catch (err) {
      fails.set(key, toUserMessage(adapter.label, err));
      throw err;
    }
  })();
  // If the deadline wins the race this rejection must not surface as unhandled.
  work.catch(() => {});

  try {
    const items = await withDeadline(work, deadlineMs ?? softDeadlineMs(), adapter.label);
    // The cache already holds the full board; hand back the depth requested,
    // exactly as a cache hit does. Without this trim, a source that returns
    // everything would leak 50 items into a call that asked for 5.
    return { items: items.slice(0, limit), fromCache: false };
  } catch (err) {
    const message = toUserMessage(adapter.label, err);
    throw new HotLensError("SOURCE_FAILED", message, { cause: err });
  }
}

/**
 * Fan out to every requested platform. One failing source never fails the
 * whole call: its message goes into `warnings` and the rest still return.
 */
export async function fetchFromPlatforms(
  platforms: string[],
  limit: number,
  options: { deadlineMs?: number } = {},
): Promise<FetchOutcome> {
  const selected = getAdapters().filter((a) => platforms.includes(a.id));
  if (selected.length === 0) {
    // A platform can be absent for two reasons that need different answers: it
    // does not exist, or it exists but needs a key this install does not have.
    // Reporting the second as "no known platform was requested" tells the user
    // to fix nothing.
    const keyed = platforms.filter((p) => (TOPHUB_PLATFORMS as readonly string[]).includes(p));
    if (keyed.length > 0) {
      throw new HotLensError(
        "PLATFORM_NEEDS_KEY",
        `${keyed.join(", ")} ${keyed.length === 1 ? "is" : "are"} not enabled in this install. ` +
          `Set HOTLENS_TOPHUB_KEY to unlock ${keyed.length === 1 ? "it" : "them"}. ` +
          `Currently available: ${availablePlatforms().join(", ")}.`,
      );
    }
    throw new HotLensError(
      "UNKNOWN_PLATFORM",
      `Unknown platform. Available now: ${availablePlatforms().join(", ")}.`,
    );
  }

  const settled = await Promise.allSettled(selected.map((a) => fetchOne(a, limit, options.deadlineMs)));

  const items: HotItem[] = [];
  const warnings: string[] = [];
  const failures: string[] = [];
  const failed: string[] = [];
  let cacheHits = 0;
  let successCount = 0;

  settled.forEach((result, index) => {
    const adapter = selected[index];
    if (result.status === "fulfilled") {
      successCount += 1;
      if (result.value.fromCache) cacheHits += 1;
      items.push(...result.value.items);
    } else {
      const message = toUserMessage(adapter.label, result.reason);
      warnings.push(message);
      failures.push(`${adapter.label}: ${message}`);
      failed.push(adapter.id);
    }
  });

  if (successCount === 0) {
    throw new AllSourcesFailedError(failures);
  }

  // Known platforms keep their declared order; anything reached by hashid sorts
  // after them, so a long-tail board never displaces a core one.
  const orderOf = (platform: string): number => {
    const index = (PLATFORM_IDS as readonly string[]).indexOf(platform);
    return index === -1 ? PLATFORM_IDS.length : index;
  };
  items.sort((a, b) => {
    if (a.platform === b.platform) return a.rank - b.rank;
    return orderOf(a.platform) - orderOf(b.platform);
  });

  return {
    items,
    warnings,
    failed,
    cached: cacheHits === selected.length,
  };
}

/**
 * Fetch one catalogue board by hashid, reusing the same cache and failure cache
 * as the core sources, so asking twice in one session is charged once.
 *
 * Fifteen seconds, not the six-second fan-out deadline. That deadline exists so
 * one slow platform cannot hold a nine-platform answer hostage; a single board
 * has nothing to hold hostage. Measured 2026-12-02: three boards cold through
 * the free tier exceeded six seconds and all three were reported as failures
 * while the data was on its way.
 */
const BOARD_DEADLINE_MS = 15_000;

export async function fetchBoard(
  board: Board,
  limit: number,
  deadlineMs = BOARD_DEADLINE_MS,
): Promise<{ items: HotItem[]; fromCache: boolean }> {
  return fetchOne(createBoardAdapter(board), limit, deadlineMs);
}

export function resetCacheForTests(): void {
  cache = null;
  failureCache = null;
}
