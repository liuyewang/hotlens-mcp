import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { availablePlatforms, fetchFromPlatforms } from "../sources/registry.js";
import type { CrossPlatformRow } from "../types.js";
import { responseTimes } from "./captureTime.js";

/** Lowercases, strips punctuation, whitespace and hashtag markers. */
export function normalizeForMatch(input: string): string {
  return input
    .normalize("NFKC")
    .replace(/^#+/, "")
    .replace(/[\s\p{P}\p{S}]/gu, "")
    .toLowerCase();
}

export function titleMatches(title: string, query: string): boolean {
  const q = normalizeForMatch(query);
  if (!q) return false;
  return normalizeForMatch(title).includes(q);
}

export function registerCrossPlatformView(server: McpServer): void {
  server.tool(
    "cross_platform_view",
    "Compare how the same topic ranks across platforms, to see who is amplifying it and who is ignoring it. Call this when the user asks whether an event is big in China, or whether different audiences care about the same thing.",
    {
      query: z
        .string()
        .min(1)
        .describe(
          "A keyword or phrase to look for, in Chinese or English. A person's name, an event, a product.",
        ),
      limit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .default(30)
        .describe("How deep to scan on each platform. Default 30."),
    },
    async ({ query, limit }) => {
      try {
        const platforms = availablePlatforms();
        const outcome = await fetchFromPlatforms(platforms, limit);

        const rows: CrossPlatformRow[] = platforms.map((platform) => {
          if (outcome.failed.includes(platform)) {
            return { platform, rank: null, title: null, unavailable: true };
          }
          const scanned = outcome.items.filter(item => item.platform === platform);
          const hit = scanned.find(item => titleMatches(item.title, query));
          const sample = hit ?? scanned[0];
          const times = {
            fetched_at: sample?.fetched_at,
            source_fetched_at: sample?.source_fetched_at,
            stale: sample?.stale,
            degraded: sample?.degraded,
          };
          if (!hit) return { platform, rank: null, title: null, ...times };
          return {
            platform,
            ...times,
            rank: hit.rank,
            title: hit.title,
            ...(hit.heat ? { heat: hit.heat } : {}),
            ...(hit.url ? { url: hit.url } : {}),
          };
        });

        const covered = rows
          .filter((r) => r.rank !== null)
          .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));

        const payload = {
          query,
          ...responseTimes(outcome.items, outcome.warnings),
          platforms_covering: covered.length,
          best_rank: covered[0]?.rank ?? null,
          // Only platforms that actually answered. A source that failed is not
          // evidence of anything about the topic.
          platforms_silent: rows
            .filter((r) => r.rank === null && !r.unavailable)
            .map((r) => r.platform),
          platforms_unavailable: rows.filter((r) => r.unavailable).map((r) => r.platform),
          rows,
          note:
            "Each row has its own capture time when available. Top-level fetched_at is the oldest capture. platforms_silent means no match within the scanned depth. platforms_unavailable means the source did not answer. Neither establishes censorship.",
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
