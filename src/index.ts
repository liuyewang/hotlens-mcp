#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadDotEnv } from "./env.js";
import { registerCrossPlatformView } from "./tools/crossPlatformView.js";
import { registerExplainTopic } from "./tools/explainTopic.js";
import { registerListHotTopics } from "./tools/listHotTopics.js";

// Load ./.env before any tool reads process.env. Client-provided env wins.
loadDotEnv();

const VERSION = "0.1.0";

const server = new McpServer({
  name: "hotlens-mcp",
  version: VERSION,
});

registerListHotTopics(server);
registerExplainTopic(server);
registerCrossPlatformView(server);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // stdout is reserved for the MCP protocol; logs must go to stderr.
  console.error(`hotlens-mcp v${VERSION} running on stdio`);
}

main().catch((err) => {
  console.error("hotlens-mcp failed to start:", err);
  process.exit(1);
});
