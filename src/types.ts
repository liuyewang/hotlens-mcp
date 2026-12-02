export const PLATFORM_IDS = [
  "weibo",
  "zhihu",
  "douyin",
  "baidu",
  "toutiao",
  "wechat",
  "bilibili",
  "juejin",
  "hackernews",
] as const;

export type PlatformId = (typeof PLATFORM_IDS)[number];

/** Platforms served by a paid aggregator; only registered when a key is set. */
export const TOPHUB_PLATFORMS: PlatformId[] = ["zhihu", "toutiao", "wechat"];

export interface HotItem {
  rank: number;
  title: string;
  url: string;
  heat?: string;
  /** Short excerpt from the platform itself. Improves explanation quality a lot. */
  summary?: string;
  platform: PlatformId;
  fetched_at: string;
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
  platform: PlatformId;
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
