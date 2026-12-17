import { validCaptureTime } from "../sources/capture-time.js";
import type { BriefItem } from "./enrich.js";

type Observation = Pick<BriefItem, "title" | "url" | "rank" | "source_fetched_at">;

// Search links and titles can recur across captures. Unknown times cannot establish identity.
export function observationKey(item: Observation): string | null {
  if (!item.title || !item.url || !Number.isSafeInteger(item.rank) || item.rank < 1 ||
      !validCaptureTime(item.source_fetched_at)) return null;
  return JSON.stringify([item.title, item.url, item.rank, item.source_fetched_at]);
}
