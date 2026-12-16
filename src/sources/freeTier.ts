// GENERATED FROM registry/boards.json by scripts/sync-registry.mjs.
// Do not edit by hand. Run npm run sync:registry after changing the registry.

import { hasSnapshotBoards, readSnapshotCache, writeSnapshotCache } from "./snapshotCache.js";

export const HOTLENS_FREE_BASE = "https://api.hotlens.ai";

export const FREE_CATEGORIES = ["news", "tech", "ent", "community", "shopping", "finance", "government", "newspaper", "general"] as const;
export type FreeCategory = (typeof FREE_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<FreeCategory, string> = {
  news: "News & media",
  tech: "Tech & product",
  ent: "Video & entertainment",
  community: "Communities & forums",
  shopping: "E-commerce bestsellers",
  finance: "Finance & investing",
  government: "Government & statistics",
  newspaper: "Newspaper front pages",
  general: "Broadly hot across topics",
};

export interface FreeBoard {
  hashid: string;
  name: string;
  display: string;
  domain: string;
  category: FreeCategory;
  groups: FreeCategory[];
  directPlatform?: string;
  freshAfterMinutes: number;
  minItems: number;
}

export const FREE_BOARDS: FreeBoard[] = [
  {
    "hashid": "KqndgxeLl9",
    "name": "微博",
    "display": "热搜榜",
    "domain": "s.weibo.com",
    "category": "news",
    "groups": [
      "news"
    ],
    "directPlatform": "weibo",
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "Jb0vmloB1G",
    "name": "百度",
    "display": "实时热点",
    "domain": "baidu.com",
    "category": "news",
    "groups": [
      "news"
    ],
    "directPlatform": "baidu",
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "mproPpoq6O",
    "name": "知乎",
    "display": "热榜",
    "domain": "zhihu.com",
    "category": "news",
    "groups": [
      "news"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "Q1Vd5Ko85R",
    "name": "36氪",
    "display": "24小时热榜",
    "domain": "36kr.com",
    "category": "tech",
    "groups": [
      "tech"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "KMZd7VOvrO",
    "name": "知乎日报",
    "display": "Today",
    "domain": "daily.zhihu.com",
    "category": "news",
    "groups": [
      "news"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "DpQvNABoNE",
    "name": "抖音",
    "display": "总榜",
    "domain": "douyin.com",
    "category": "ent",
    "groups": [
      "ent"
    ],
    "directPlatform": "douyin",
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "Y2KeDGQdNP",
    "name": "少数派",
    "display": "热门文章",
    "domain": "sspai.com",
    "category": "tech",
    "groups": [
      "tech"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "mDOvnyBoEB",
    "name": "豆瓣电影",
    "display": "豆瓣新片榜",
    "domain": "movie.douban.com",
    "category": "ent",
    "groups": [
      "ent"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "5VaobgvAj1",
    "name": "虎嗅网",
    "display": "热文",
    "domain": "huxiu.com",
    "category": "tech",
    "groups": [
      "tech"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "Om4ejxvxEN",
    "name": "百度贴吧",
    "display": "热议榜",
    "domain": "tieba.baidu.com",
    "category": "community",
    "groups": [
      "community"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "4KvxEX0dkx",
    "name": "微信读书",
    "display": "总榜",
    "domain": "weread.qq.com",
    "category": "ent",
    "groups": [
      "ent"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "yjvQDpjobg",
    "name": "淘宝 ‧ 天猫",
    "display": "热销总榜",
    "domain": "taobao.com",
    "category": "shopping",
    "groups": [
      "shopping"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "7Gdab3peQy",
    "name": "淘宝 ‧ 天猫",
    "display": "每日爆款清单",
    "domain": "taobao.com",
    "category": "shopping",
    "groups": [
      "shopping"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "L4MdA5ldxD",
    "name": "小红书",
    "display": "热榜",
    "domain": "xiaohongshu.com",
    "category": "general",
    "groups": [
      "general",
      "ent"
    ],
    "freshAfterMinutes": 540,
    "minItems": 5
  },
  {
    "hashid": "ARe1QZ2e7n",
    "name": "拼多多",
    "display": "实时热销",
    "domain": "yangkeduo.com",
    "category": "shopping",
    "groups": [
      "shopping"
    ],
    "freshAfterMinutes": 540,
    "minItems": 5
  },
  {
    "hashid": "x9ozqX7eXb",
    "name": "今日热卖",
    "display": "全网线报聚合",
    "domain": "remai.today",
    "category": "shopping",
    "groups": [
      "shopping"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "0MdKam4ow1",
    "name": "第一财经",
    "display": "新闻排行周榜",
    "domain": "yicai.com",
    "category": "finance",
    "groups": [
      "finance"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "X12owXzvNV",
    "name": "雪球",
    "display": "今日话题",
    "domain": "xueqiu.com",
    "category": "finance",
    "groups": [
      "finance"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "YKd6JOqdaP",
    "name": "国家统计局",
    "display": "最新数据发布",
    "domain": "stats.gov.cn",
    "category": "government",
    "groups": [
      "government"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "rYqoXQ8vOD",
    "name": "GitHub",
    "display": "Trending Today",
    "domain": "github.com",
    "category": "tech",
    "groups": [
      "tech"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "rx9ozj7oXb",
    "name": "新浪财经新闻",
    "display": "点击量排行",
    "domain": "sina.com.cn",
    "category": "finance",
    "groups": [
      "finance"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "n3moBVoN5O",
    "name": "CSDN",
    "display": "今日头条热点",
    "domain": "csdn.net",
    "category": "tech",
    "groups": [
      "tech"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "Ywv4J0xePa",
    "name": "国家统计局",
    "display": "数据解读",
    "domain": "stats.gov.cn",
    "category": "government",
    "groups": [
      "government"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "QaqeEaVe9R",
    "name": "掘金",
    "display": "全站本周最热",
    "domain": "juejin.cn",
    "category": "tech",
    "groups": [
      "tech"
    ],
    "directPlatform": "juejin",
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "3adqZlMeng",
    "name": "中华人民共和国外交部",
    "display": "发言人表态",
    "domain": "fmprc.gov.cn",
    "category": "news",
    "groups": [
      "news"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "VaobJ88oAj",
    "name": "站酷",
    "display": "作品总榜",
    "domain": "zcool.com.cn",
    "category": "tech",
    "groups": [
      "tech"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "3QeLX0Ge7k",
    "name": "创业邦",
    "display": "72小时热文榜",
    "domain": "cyzone.cn",
    "category": "tech",
    "groups": [
      "tech"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "qndgNRZvLl",
    "name": "36氪",
    "display": "收藏榜",
    "domain": "36kr.com",
    "category": "tech",
    "groups": [
      "tech"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "YqoXVNzdOD",
    "name": "每日经济新闻",
    "display": "电子报",
    "domain": "nbd.com.cn",
    "category": "newspaper",
    "groups": [
      "newspaper"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "x9oz0gndXb",
    "name": "南方都市报",
    "display": "电子报",
    "domain": "epaper.oeeee.com",
    "category": "newspaper",
    "groups": [
      "newspaper"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "wkvlPjqvz1",
    "name": "中国教育报",
    "display": "电子报",
    "domain": "paper.jyb.cn",
    "category": "newspaper",
    "groups": [
      "newspaper"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "Vaob1JqeAj",
    "name": "东方财富网",
    "display": "策略报告",
    "domain": "data.eastmoney.com",
    "category": "finance",
    "groups": [
      "finance"
    ],
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "74KvxwokxM",
    "name": "哔哩哔哩",
    "display": "全站日榜",
    "domain": "bilibili.com",
    "category": "ent",
    "groups": [
      "ent"
    ],
    "directPlatform": "bilibili",
    "freshAfterMinutes": 1560,
    "minItems": 1
  },
  {
    "hashid": "WxPub00001",
    "name": "微信公众号",
    "display": "最新",
    "domain": "mp.weixin.qq.com",
    "category": "general",
    "groups": [
      "general",
      "ent",
      "news",
      "tech"
    ],
    "freshAfterMinutes": 540,
    "minItems": 5
  }
];

export function boardsInCategory(category: FreeCategory, limit = 3): FreeBoard[] {
  return FREE_BOARDS.filter((board) => board.groups.includes(category)).slice(0, limit);
}

export function populatedCategories(): string[] {
  return FREE_CATEGORIES.filter((category) => FREE_BOARDS.some((board) => board.groups.includes(category)));
}

export interface SnapshotItem {
  rank: number;
  title: string;
  url: string;
  extra?: string;
  description?: string;
  thumbnail?: string;
  published_at?: string;
  duration_sec?: number;
  interactions?: {
    views?: string;
    likes?: string;
    comments?: string;
    saves?: string;
  };
}

export interface SnapshotBoard extends FreeBoard {
  items: SnapshotItem[];
  error?: string;
  source_fetched_at?: string | null;
  last_success_at?: string;
  last_attempt_at?: string;
  degraded?: boolean;
  stale?: boolean;
  last_error?: string;
}

export interface CategorySnapshot {
  category: string;
  generated_at: string;
  attempted: number;
  ok: number;
  stale?: boolean;
  degraded?: boolean;
  source?: "network" | "disk";
  warning?: string;
  boards: SnapshotBoard[];
}

export async function fetchCategorySnapshot(category: string, timeoutMs = 12000, boards = 3): Promise<CategorySnapshot> {
  try {
    // Preserve the default cache coverage even when the caller displays fewer rows.
    const query = boards > 3 ? `?boards=${boards}` : "";
    const res = await fetch(`${HOTLENS_FREE_BASE}/v1/snapshot/${category}${query}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`free snapshot returned HTTP ${res.status}`);
    const body = (await res.json()) as { data?: CategorySnapshot };
    if (!hasSnapshotBoards(body.data?.boards) || body.data.category !== category) throw new Error("free snapshot returned an unexpected shape");
    writeSnapshotCache(category, body.data);
    return { ...body.data, source: "network" };
  } catch (error) {
    const cached = readSnapshotCache<CategorySnapshot>(category);
    if (cached) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        ...cached,
        source: "disk",
        stale: true,
        warning: `Live snapshot failed (${detail}); serving the last successful local copy from ${cached.generated_at}.`,
      };
    }
    throw error;
  }
}
