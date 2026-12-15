export const PLATFORM_IDS = [
  "weibo",
  "zhihu",
  "douyin",
  "baidu",
  "bilibili",
  "juejin",
  "hackernews",
] as const;

// `toutiao` and `wechat` were here until 0.8.0. Both upstream boards went 404
// (measured 2026-12-03: x9ozB4KoXb and WnBe01o371), so the ids promised data
// that no longer exists. WeChat readers should use `board: "WxPub00001"` (our
// own scraper, fresher than the paid board ever was) or `category: "general"`.

export type PlatformId = (typeof PLATFORM_IDS)[number];

/**
 * Platforms that only work with the caller's own aggregator key.
 *
 * Empty as of 0.6.1. WeChat 24h used to live here on the belief that its page
 * was not readable without a key. That was a guess and it was wrong: the page
 * parses to the same 30 items the paid API returns, read counts included. Every
 * platform now works with no key at all. The constant stays so the
 * PLATFORM_NEEDS_KEY branch remains correct if a keyed-only source is added.
 */
export const TOPHUB_PLATFORMS: PlatformId[] = [];

/**
 * Platforms reached through the free tier at api.hotlens.ai.
 *
 * None of these need a key. The service holds one, the board is on its
 * allowlist, and the caller pays nothing. Local direct fetches were tried and
 * refused (Zhihu answers 401 on every hot-list endpoint), so the aggregator's
 * copy is the only source that works. If a caller does supply a key, their own
 * quota is used first and this tier is only the fallback.
 */
export const FREE_TIER_PLATFORMS: PlatformId[] = ["zhihu"];

/**
 * A board in the aggregator's catalogue.
 *
 * There are 800+ of these (measured 2026-12-02: eight pages of 100, still
 * full), covering 473 domains. Only nine are treated as first-class platforms
 * because only those can be reached without spending a paid call. The rest are
 * addressable by hashid when someone actually wants them.
 */
export interface Board {
  hashid: string;
  /** Site name, e.g. 知乎 */
  name: string;
  /** Board type on that site, e.g. 热榜 */
  display: string;
  domain: string;
  /** Site icon, when the provider supplies one. */
  logo?: string;
  /** Category id from the provider's own table: news, tech, ent, wxmp, ... */
  category: string;
  cid: string;
}

export interface HotItem {
  rank: number;
  title: string;
  url: string;
  heat?: string;
  /** Short excerpt from the platform itself. Improves explanation quality a lot. */
  summary?: string;
  /** Cover image, when the source provides one. Only the aggregator does today. */
  thumbnail?: string;
  /**
   * Either one of the known PlatformIds, or a domain string for a board reached
   * by hashid. Widened on purpose: pinning this to a union would mean the 800
   * boards the catalogue exposes could never be returned.
   */
  platform: PlatformId | string;
  fetched_at: string;
  /** Present on snapshot items. Null when only snapshot generation time was known. */
  source_fetched_at?: string | null;
  stale?: boolean;
  degraded?: boolean;
}

export interface SourceResult {
  platform: PlatformId;
  items: HotItem[];
  error?: string;
}

export type Sentiment = "positive" | "negative" | "neutral" | "contested";
export type Confidence = "low" | "medium" | "high";

export interface Explanation {
  title_en: string;
  background: string;
  why_it_matters: string;
  entities: string[];
  sentiment: Sentiment;
  confidence: Confidence;
  caveats?: string;
}

export interface DegradedExplanation {
  degraded: true;
  reason: string;
  item: { title: string; platform?: string };
  hint: string;
}

export interface CrossPlatformRow {
  platform: PlatformId | string;
  fetched_at?: string;
  source_fetched_at?: string | null;
  stale?: boolean;
  degraded?: boolean;
  /**
   * null means one of two very different things. `unavailable: true` means the
   * source did not answer this call; `unavailable` absent means the source
   * answered and the topic was not in the scanned depth. Collapsing both into
   * "silent" invites a censorship conclusion the data cannot support.
   */
  rank: number | null;
  title: string | null;
  unavailable?: boolean;
  heat?: string;
  url?: string;
}
