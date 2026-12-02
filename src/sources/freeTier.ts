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
  "finance",
  "shopping",
  "developer",
  "community",
  "entertainment",
] as const;

export type FreeCategory = (typeof FREE_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<FreeCategory, string> = {
  news: "News and current affairs",
  tech: "Technology",
  finance: "Finance and markets",
  shopping: "E-commerce and deals",
  developer: "Developer and open source",
  community: "Forums and communities",
  entertainment: "Entertainment and video",
};

export const FREE_BOARDS: FreeBoard[] = [
  { hashid: "KqndgxeLl9", name: "微博", display: "热搜榜", domain: "s.weibo.com", category: "news" },
  { hashid: "Jb0vmloB1G", name: "百度", display: "实时热点", domain: "baidu.com", category: "news" },
  { hashid: "x9ozB4KoXb", name: "今日头条", display: "头条热榜", domain: "toutiao.com", category: "news" },
  { hashid: "wWmoO5Rd4E", name: "澎湃", display: "热榜", domain: "thepaper.cn", category: "news" },
  { hashid: "mproPpoq6O", name: "知乎", display: "热榜", domain: "zhihu.com", category: "news" },
  { hashid: "WnBe01o371", name: "微信", display: "24h热文榜", domain: "mp.weixin.qq.com", category: "news" },

  { hashid: "Q1Vd5Ko85R", name: "36氪", display: "24小时热榜", domain: "36kr.com", category: "tech" },
  { hashid: "74Kvx59dkx", name: "IT之家", display: "日榜", domain: "ithome.com", category: "tech" },
  { hashid: "Y2KeDGQdNP", name: "少数派", display: "热门文章", domain: "sspai.com", category: "tech" },

  { hashid: "qndg5MpoLl", name: "财联社", display: "热门文章排行榜", domain: "cls.cn", category: "finance" },
  { hashid: "X12owXzvNV", name: "雪球", display: "今日话题", domain: "xueqiu.com", category: "finance" },
  { hashid: "YqoXWJxeOD", name: "东方财富网", display: "财经导读", domain: "finance.eastmoney.com", category: "finance" },

  { hashid: "YqoXzV6dOD", name: "京东", display: "热销总榜", domain: "jd.com", category: "shopping" },
  { hashid: "yjvQDpjobg", name: "淘宝·天猫", display: "热销总榜", domain: "taobao.com", category: "shopping" },
  { hashid: "ARe1QZ2e7n", name: "拼多多", display: "实时热销榜", domain: "p.pinduoduo.com", category: "shopping" },
  { hashid: "Y2KeDmQoNP", name: "什么值得买", display: "京东好价榜", domain: "smzdm.com", category: "shopping" },

  { hashid: "rYqoXQ8vOD", name: "GitHub", display: "Trending Today", domain: "github.com", category: "developer" },
  { hashid: "QaqeEaVe9R", name: "掘金", display: "全站本周最热", domain: "juejin.cn", category: "developer" },
  { hashid: "n3moBVoN5O", name: "CSDN", display: "今日头条热点", domain: "blog.csdn.net", category: "developer" },
  { hashid: "rYqoXZzdOD", name: "开源中国", display: "热门资讯", domain: "oschina.net", category: "developer" },

  { hashid: "G47o8weMmN", name: "虎扑社区", display: "步行街热帖", domain: "bbs.hupu.com", category: "community" },
  { hashid: "NKGoRAzel6", name: "吾爱破解", display: "今日热帖", domain: "52pojie.cn", category: "community" },
  { hashid: "KqndgxxeLl", name: "豆瓣", display: "每日发现", domain: "douban.com", category: "community" },

  { hashid: "74KvxwokxM", name: "哔哩哔哩", display: "全站日榜", domain: "bilibili.com", category: "entertainment" },
  { hashid: "DpQvNABoNE", name: "抖音", display: "总榜", domain: "douyin.com", category: "entertainment" },
  { hashid: "mDOvnyBoEB", name: "豆瓣电影", display: "新片榜", domain: "movie.douban.com", category: "entertainment" },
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
