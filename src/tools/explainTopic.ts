import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { loadConfig } from "../config.js";
import { explainTitle } from "../enrich/explain.js";
import { PLATFORM_IDS } from "../types.js";

export function registerExplainTopic(server: McpServer): void {
  server.tool(
    "explain_topic",
    "Translate one Chinese trending title into English and explain the context behind it: who is involved, why it matters, and which entities it mentions. Call this whenever a raw Chinese headline is not self-explanatory to a non-Chinese reader. This is the core tool of this server.",
    {
      title: z
        .string()
        .min(1)
        .describe("The raw trending title, exactly as returned by list_hot_topics."),
      platform: z
        .enum(PLATFORM_IDS)
        .optional()
        .describe("Which platform the title came from. Helps the model calibrate tone."),
      heat: z
        .string()
        .optional()
        .describe("Optional heat/score string from list_hot_topics, copied verbatim."),
      summary: z
        .string()
        .optional()
        .describe(
          "Optional summary field from list_hot_topics, copied verbatim. When present it sharply improves accuracy, because it is the platform's own description of the entry.",
        ),
    },
    async ({ title, platform, heat, summary }) => {
      try {
        const config = loadConfig();
        const result = await explainTitle({ title, platform, heat, summary }, config);
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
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
