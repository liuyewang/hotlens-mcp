import { TtlCache } from "../cache.js";
import { loadConfig } from "../config.js";
import { AllSourcesFailedError, toUserMessage } from "../errors.js";
import type { HotItem, PlatformId } from "../types.js";
import { baidu } from "./baidu.js";
import { bilibili } from "./bilibili.js";
import { douyin } from "./douyin.js";
import { hackernews } from "./hackernews.js";
import { juejin } from "./juejin.js";
import { weibo } from "./weibo.js";
import type { SourceAdapter } from "./types.js";

export const adapters: SourceAdapter[] = [
  weibo,
  douyin,
  baidu,
  bilibili,
  juejin,
  hackernews,
];

export const ALL_PLATFORMS: PlatformId[] = adapters.map((a) => a.id);

let cache: TtlCache<HotItem[]> | null = null;

function getCache(): TtlCache<HotItem[]> {
  if (!cache) {
    cache = new TtlCache<HotItem[]>(loadConfig().cacheTtlMs);
  }
  return cache;
}

export interface FetchOutcome {
  items: HotItem[];
  warnings: string[];
  cached: boolean;
}

async function fetchOne(
  adapter: SourceAdapter,
  limit: number,
): Promise<{ items: HotItem[]; fromCache: boolean }> {
  const store = getCache();
  const key = `${adapter.id}:${limit}`;
  const hit = store.get(key);
  if (hit) return { items: hit, fromCache: true };

  const items = await adapter.fetch(limit);
  store.set(key, items);
  return { items, fromCache: false };
}

/**
 * Fan out to every requested platform. One failing source never fails the
 * whole call: its message goes into `warnings` and the rest still return.
 */
export async function fetchFromPlatforms(
  platforms: PlatformId[],
  limit: number,
): Promise<FetchOutcome> {
  const selected = adapters.filter((a) => platforms.includes(a.id));
  if (selected.length === 0) {
    throw new AllSourcesFailedError(["No known platform was requested"]);
  }

  const settled = await Promise.allSettled(selected.map((a) => fetchOne(a, limit)));

  const items: HotItem[] = [];
  const warnings: string[] = [];
  const failures: string[] = [];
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
    }
  });

  if (successCount === 0) {
    throw new AllSourcesFailedError(failures);
  }

  items.sort((a, b) => {
    if (a.platform === b.platform) return a.rank - b.rank;
    return ALL_PLATFORMS.indexOf(a.platform) - ALL_PLATFORMS.indexOf(b.platform);
  });

  return {
    items,
    warnings,
    cached: cacheHits === selected.length,
  };
}

export function resetCacheForTests(): void {
  cache = null;
}
