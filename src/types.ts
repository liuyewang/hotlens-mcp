export const PLATFORM_IDS = [
  "weibo",
  "douyin",
  "baidu",
  "bilibili",
  "juejin",
  "hackernews",
] as const;

export type PlatformId = (typeof PLATFORM_IDS)[number];

export interface HotItem {
  rank: number;
  title: string;
  url: string;
  heat?: string;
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
  rank: number | null;
  title: string | null;
  heat?: string;
  url?: string;
}
