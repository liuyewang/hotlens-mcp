import type { HotItem, PlatformId } from "../types.js";

export interface SourceAdapter {
  id: PlatformId;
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

export function makeItem(
  platform: PlatformId,
  rank: number,
  title: string,
  url: string,
  heat?: string,
): HotItem {
  return {
    rank,
    title: title.trim(),
    url,
    ...(heat ? { heat } : {}),
    platform,
    fetched_at: new Date().toISOString(),
  };
}
