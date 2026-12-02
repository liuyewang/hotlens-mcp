/**
 * The free tier's board list, mirrored from `worker/src/index.ts`.
 *
 * Two copies exist because the Worker runs on Cloudflare and this package runs
 * on the user's machine, and neither can import from the other. They must be
 * edited together: `worker/src/index.ts` decides what `/v1/boards/:hashid`
 * actually serves, and this file decides what `category` expands to. A board
 * added here but not there answers 404; the error says so rather than lying.
 *
 * Kept deliberately short. Every board is paid for once per cache window on the
 * service's key, so this list is a budget, not a catalogue.
 */

export const HOTLENS_FREE_BASE = "https://api.hotlens.ai";

export interface FreeBoard {
  hashid: string;
  name: string;
  display: string;
  domain: string;
  category: FreeCategory;
}

export const FREE_CATEGORIES = [
  "news",
  "tech",
  "ent",
  "community",
  "shopping",
  "finance",
] as const;

export type FreeCategory = (typeof FREE_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<FreeCategory, string> = {
  news: "News and current affairs",
  tech: "Technology",
  ent: "Entertainment and video",
  community: "Forums and communities",
  shopping: "E-commerce and deals",
  finance: "Finance and markets",
};

export const FREE_BOARDS: FreeBoard[] = [
  // The account's watchlist: 35 boards, refreshed twice a day plus webhook
  // pushes. This list used to be a hand-maintained 26-board allowlist; it
  // drifted from the service twice, so it is generated from watchlist.json now.
  { hashid: "wkvl61yez1", name: "Google Alert - 服装趋势", display: "", domain: "", category: "shopping" },
  { hashid: "WmoOrPRe4E", name: "Google Alert - 电商服装", display: "", domain: "", category: "shopping" },
  { hashid: "5PdM1qGdmg", name: "美国信用卡指南", display: "", domain: "", category: "finance" },
  { hashid: "74KvxwokxM", name: "哔哩哔哩", display: "", domain: "", category: "ent" },
  { hashid: "mDOvnyBoEB", name: "豆瓣电影", display: "", domain: "", category: "ent" },
  { hashid: "DpQvNABoNE", name: "抖音", display: "", domain: "", category: "ent" },
  { hashid: "X12owXzvNV", name: "雪球", display: "", domain: "", category: "finance" },
  { hashid: "rYqoXQ8vOD", name: "GitHub", display: "", domain: "", category: "tech" },
  { hashid: "0MdKam4ow1", name: "第一财经", display: "", domain: "", category: "finance" },
  { hashid: "QaqeEaVe9R", name: "掘金", display: "", domain: "", category: "tech" },
  { hashid: "YqoXzVXdOD", name: "MCN机构", display: "", domain: "", category: "ent" },
  { hashid: "3QeLX0Ge7k", name: "创业邦", display: "", domain: "", category: "tech" },
  { hashid: "4KvxEX0dkx", name: "微信读书", display: "", domain: "", category: "ent" },
  { hashid: "x9ozqX7eXb", name: "今日热卖", display: "", domain: "", category: "shopping" },
  { hashid: "Vaob1JqeAj", name: "东方财富网", display: "", domain: "", category: "finance" },
  { hashid: "qndgNRZvLl", name: "36氪", display: "", domain: "", category: "tech" },
  { hashid: "KqndgxeLl9", name: "微博", display: "", domain: "", category: "news" },
  { hashid: "5VaobgvAj1", name: "虎嗅网", display: "", domain: "", category: "tech" },
  { hashid: "mproPpoq6O", name: "知乎", display: "", domain: "", category: "community" },
  { hashid: "Y2KeDGQdNP", name: "少数派", display: "", domain: "", category: "tech" },
  { hashid: "KMZd7VOvrO", name: "知乎日报", display: "", domain: "", category: "news" },
  { hashid: "Om4ejxvxEN", name: "百度贴吧", display: "", domain: "", category: "community" },
  { hashid: "Ywv4J0xePa", name: "国家统计局", display: "", domain: "", category: "finance" },
  { hashid: "7Gdab3peQy", name: "淘宝 ‧ 天猫", display: "", domain: "", category: "shopping" },
  { hashid: "VaobJ88oAj", name: "站酷", display: "", domain: "", category: "tech" },
  { hashid: "3adqZlMeng", name: "中华人民共和国外交部", display: "", domain: "", category: "news" },
  { hashid: "rx9ozj7oXb", name: "新浪财经新闻", display: "", domain: "", category: "finance" },
  { hashid: "Q1Vd5Ko85R", name: "36氪", display: "", domain: "", category: "tech" },
  { hashid: "n3moBVoN5O", name: "CSDN", display: "", domain: "", category: "tech" },
  { hashid: "yjvQDpjobg", name: "淘宝 ‧ 天猫", display: "", domain: "", category: "shopping" },
  { hashid: "Q1Vd5RLe85", name: "ONE · 一个", display: "", domain: "", category: "ent" },
  { hashid: "mproPp5oq6", name: "小众软件", display: "", domain: "", category: "tech" },
  { hashid: "WnBe0pbe37", name: "异次元软件世界", display: "", domain: "", category: "tech" },
  { hashid: "L4MdA5ldxD", name: "小红书", display: "", domain: "", category: "ent" },
  { hashid: "ARe1QZ2e7n", name: "拼多多", display: "", domain: "", category: "shopping" },
];

const BY_HASHID = new Map(FREE_BOARDS.map((b) => [b.hashid, b]));

export function freeBoardByHashid(hashid: string): FreeBoard | undefined {
  return BY_HASHID.get(hashid);
}

/**
 * Boards to read when a caller names a vertical rather than a board.
 *
 * Capped at three per category. Asking for all of a category's boards at once
 * multiplies the payload without adding a different story: 36kr, IT之家 and
 * 少数派 overlap heavily on any given day.
 */
export function boardsInCategory(category: FreeCategory, max = 3): FreeBoard[] {
  return FREE_BOARDS.filter((b) => b.category === category).slice(0, max);
}

/** Categories that actually have boards, for building the enum. */
export function populatedCategories(): FreeCategory[] {
  return FREE_CATEGORIES.filter((c) => FREE_BOARDS.some((b) => b.category === c));
}

/** One board as it appears inside a published snapshot. */
export interface SnapshotBoard {
  hashid: string;
  name: string;
  display: string;
  domain: string;
  items: Array<{
    rank: number;
    title: string;
    url: string;
    extra?: string;
    description?: string;
    thumbnail?: string;
  }>;
  error?: string;
}

export interface CategorySnapshot {
  category: string;
  generated_at: string;
  attempted: number;
  ok: number;
  boards: SnapshotBoard[];
}

/**
 * The whole vertical, in one request.
 *
 * The service publishes a snapshot twice a day; this reads it. One request
 * beats three concurrent board reads both in latency and in the number of
 * boards we can offer -- a caller asking for `news` used to be capped at the
 * three curated boards because each one was a separate upstream call, and now
 * every board in the vertical is already in the same payload.
 */
export async function fetchCategorySnapshot(category: FreeCategory): Promise<CategorySnapshot> {
  const res = await fetch(`${HOTLENS_FREE_BASE}/v1/snapshot/${category}`, {
    signal: AbortSignal.timeout(25_000),
  });
  const body = (await res.json()) as
    | { data: CategorySnapshot }
    | { error?: boolean; status?: number; msg?: string };

  if (!res.ok || "error" in body) {
    const msg = "error" in body ? (body.msg ?? `HTTP ${res.status}`) : `HTTP ${res.status}`;
    throw new Error(`snapshot for ${category} unavailable: ${msg}`);
  }
  return (body as { data: CategorySnapshot }).data;
}
