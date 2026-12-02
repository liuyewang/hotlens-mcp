import type { HotItem, PlatformId } from "../types.js";

export interface SourceAdapter {
  /** A PlatformId for the nine core sources, or a domain for a long-tail board. */
  id: string;
  /** Human-readable name used in error messages. */
  label: string;
  requiresCookie: boolean;
  fetch(limit: number): Promise<HotItem[]>;
}

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

export async function fetchText(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000,
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        "User-Agent": UA,
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        ...(init.headers ?? {}),
      },
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`) as Error & { status: number };
      err.status = res.status;
      throw err;
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJson<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000,
): Promise<T> {
  const text = await fetchText(url, init, timeoutMs);
  return JSON.parse(text) as T;
}

/**
 * Heat counters arrive as raw integers (1099496, 12025057). Agents read them
 * far better as "1.1M" than as a twelve-digit number, and the raw value loses
 * nothing important at this scale.
 */
export function formatHeat(value: number | undefined): string | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(value);
}

export function makeItem(
  platform: PlatformId | string,
  rank: number,
  title: string,
  url: string,
  heat?: string,
  summary?: string,
  thumbnail?: string,
): HotItem {
  const cleanSummary = summary?.replace(/\s+/g, " ").trim();
  const cleanThumb = thumbnail?.trim();
  return {
    rank,
    title: title.trim(),
    url,
    ...(heat ? { heat } : {}),
    ...(cleanSummary ? { summary: cleanSummary.slice(0, 300) } : {}),
    ...(cleanThumb ? { thumbnail: cleanThumb } : {}),
    platform,
    fetched_at: new Date().toISOString(),
  };
}
