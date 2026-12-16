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

function titleMatcher(query: string) {
  const q = normalizeForMatch(query);
  if (!q) return null;
  // Keep word boundaries before punctuation removal. Han characters may
  // touch an abbreviation, but "house" and "U.S.A." are not matches for US.
  if (/^[a-z]{2}$/.test(q)) {
    const word = String.raw`[\p{Script=Latin}\p{Number}\p{Mark}_]`;
    const abbreviation = new RegExp(String.raw`(?<!${word}|[a-z]\.)${q[0]}\.?${q[1]}(?!${word}|\.[a-z])`, "u");
    return (title: string) => abbreviation.test(title.normalize("NFKC").toLowerCase());
  }
  return (title: string) => normalizeForMatch(title).includes(q);
}

export function titleMatches(title: string, query: string): boolean {
  return titleMatcher(query)?.(title) ?? false;
}

export function registerCrossPlatformView(server: McpServer): void {
  server.tool(
    "cross_platform_view",
    "Compare keyword matches in original board titles. Returns the highest-ranked match and scan depth per platform. Check each source before treating matches as the same event.",
    {
      query: z
        .string()
        .min(1)
        .describe(
          "Use wording from the original title. English terms are not translated. Two-letter Latin terms match whole abbreviations.",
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
        const matches = titleMatcher(query);
        if (!matches) throw new Error("Provide a keyword containing letters or numbers.");
        const platforms = availablePlatforms();
        const outcome = await fetchFromPlatforms(platforms, limit);

        const rows: CrossPlatformRow[] = platforms.map((platform) => {
          if (outcome.failed.includes(platform)) {
            return { platform, rank: null, title: null, scanned: 0, matches: null, unavailable: true };
          }
          const scanned = outcome.items.filter(item => item.platform === platform);
          const hits = scanned.filter(item => matches(item.title));
          const hit = hits[0];
          const sample = hit ?? scanned[0];
          const coverage = {
            scanned: scanned.length,
            matches: hits.length,
            fetched_at: sample?.fetched_at,
            source_fetched_at: sample?.source_fetched_at,
            stale: sample?.stale,
            degraded: sample?.degraded,
          };
          if (!hit) return { platform, rank: null, title: null, ...coverage };
          return {
            platform,
            ...coverage,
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
            "Rows show the highest-ranked original title matching the query, plus counts of titles scanned and matched. Matches may concern different stories. Check sources before assuming the same event. Capture times may differ. Top-level fetched_at is the oldest capture. platforms_silent means no title matched within the scanned depth. platforms_unavailable means the source did not answer. Neither establishes censorship.",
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
