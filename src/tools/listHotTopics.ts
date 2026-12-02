import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { availablePlatforms, fetchFromPlatforms } from "../sources/registry.js";
import { PLATFORM_IDS } from "../types.js";

export function registerListHotTopics(server: McpServer): void {
  server.tool(
    "list_hot_topics",
    "List what is currently trending on Chinese platforms (Weibo, Douyin, Baidu, Bilibili, Juejin, Zhihu, Toutiao, WeChat 24h) or Hacker News. Call this when the user asks what China is talking about right now, or when you need raw trending titles before explaining them with explain_topic. Omit `platform` to get every source this install has enabled at once.",
    {
      platform: z
        .enum(PLATFORM_IDS)
        .optional()
        .describe(
          "Restrict to one platform. Omit to get all enabled platforms at once. Weibo is the loudest public-opinion signal; Douyin is what people are watching; Baidu is news search; Bilibili is video; Juejin is developer articles; Hacker News is the English-language tech baseline. Zhihu (long-form opinion, entries carry a `summary`), Toutiao (mass-market news) and WeChat (closed ecosystem) are only present when this install has an aggregator key — if one is refused, tell the user it needs HOTLENS_TOPHUB_KEY rather than that the platform does not exist.",
        ),
      limit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .default(20)
        .describe("How many items per platform, 1-50. Default 20."),
    },
    async ({ platform, limit }) => {
      const platforms = platform ? [platform] : availablePlatforms();
      try {
        const outcome = await fetchFromPlatforms(platforms, limit);
        const payload = {
          fetched_at: new Date().toISOString(),
          cached: outcome.cached,
          count: outcome.items.length,
          warnings: outcome.warnings,
          items: outcome.items,
        };
        return {
          content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: err instanceof Error ? err.message : String(err),
            },
          ],
        };
      }
    },
  );
}
