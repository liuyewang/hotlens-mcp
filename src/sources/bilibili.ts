import type { HotItem } from "../types.js";
import { fetchJson, formatHeat, makeItem, type SourceAdapter } from "./types.js";

interface BiliVideo {
  title?: string;
  bvid?: string;
  short_link_v2?: string;
  stat?: { view?: number };
}

interface BiliResponse {
  code: number;
  message?: string;
  data?: { list?: BiliVideo[] };
}

/**
 * Bilibili returns code -352 once it decides a client is a robot, and once that
 * happens every request from the same IP fails for a while — measured 1 success
 * then 4 straight failures in five one-second-apart calls.
 *
 * The missing piece is not the Referer, it is the device fingerprint: with an
 * anonymous `buvid3` cookie the same request succeeds repeatedly (3/3 measured
 * 2026-12-02). The value is free to obtain and stable per client, so it is
 * fetched once and reused for the life of the process.
 */
let cachedBuvid: string | undefined;

async function getBuvid(): Promise<string | undefined> {
  if (cachedBuvid) return cachedBuvid;
  try {
    const json = await fetchJson<{ data?: { b_3?: string } }>(
      "https://api.bilibili.com/x/frontend/finger/spi",
      {},
      6000,
    );
    const value = json.data?.b_3;
    if (value) {
      cachedBuvid = value;
      return value;
    }
  } catch {
    // Falling through to a cookieless request is still worth trying.
  }
  return undefined;
}
export const bilibili: SourceAdapter = {
  id: "bilibili",
  label: "Bilibili Ranking",
  requiresCookie: false,

  async fetch(limit: number): Promise<HotItem[]> {
    const buvid = await getBuvid();
    const json = await fetchJson<BiliResponse>(
      "https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all",
      {
        headers: {
          Referer: "https://www.bilibili.com/",
          ...(buvid ? { Cookie: `buvid3=${buvid}` } : {}),
        },
      },
    );

    if (json.code !== 0) {
      // A stale fingerprint is the one failure worth retrying once.
      if (json.code === -352 && buvid) {
        cachedBuvid = undefined;
        const fresh = await getBuvid();
        if (fresh) {
          const retry = await fetchJson<BiliResponse>(
            "https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all",
            {
              headers: {
                Referer: "https://www.bilibili.com/",
                Cookie: `buvid3=${fresh}`,
              },
            },
          );
          if (retry.code === 0) {
            return (retry.data?.list ?? []).slice(0, limit).map((v, i) =>
              makeItem(
                "bilibili",
                i + 1,
                String(v.title ?? ""),
                v.short_link_v2 ?? (v.bvid ? `https://www.bilibili.com/video/${v.bvid}` : ""),
                formatHeat(v.stat?.view),
              ),
            );
          }
        }
      }
      throw new Error(`Bilibili returned code ${json.code}: ${json.message ?? ""}`);
    }

    return (json.data?.list ?? []).slice(0, limit).map((v, i) =>
      makeItem(
        "bilibili",
        i + 1,
        String(v.title ?? ""),
        v.short_link_v2 ?? (v.bvid ? `https://www.bilibili.com/video/${v.bvid}` : ""),
        formatHeat(v.stat?.view),
      ),
    );
  },
};
