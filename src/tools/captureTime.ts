import type { HotItem } from "../types.js";

/** Use the oldest contributing capture so one fresh source cannot mask a cached board. */
export function responseTimes(items: HotItem[], warnings: string[] = []) {
  let fetched_at: string | null = null;
  for (const item of items) {
    const ms = Date.parse(item.fetched_at);
    if (Number.isFinite(ms) && (!fetched_at || ms < Date.parse(fetched_at))) fetched_at = item.fetched_at;
  }
  if (items.some(item => item.source_fetched_at === null)) {
    warnings = [...warnings, "Items with source_fetched_at=null use snapshot generation time for fetched_at. Their collection time is unknown."];
  }
  const stale = items.some(item => item.stale);
  const degraded = items.some(item => item.degraded);
  if (stale || degraded) {
    warnings = [...warnings, "Some sources are stale or degraded. Check individual flags and capture times before citing rankings."];
  }
  return {
    fetched_at,
    responded_at: new Date().toISOString(),
    ...(stale ? { stale } : {}),
    ...(degraded ? { degraded } : {}),
    warnings,
  };
}
