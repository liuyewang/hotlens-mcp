#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readFileSync } from "node:fs";
import { loadReaderEnv } from "./env.js";
import { registerCrossPlatformView } from "./tools/crossPlatformView.js";
import { registerExplainTopic } from "./tools/explainTopic.js";
import { registerGetHistory } from "./tools/getHistory.js";
import { registerListBoards } from "./tools/listBoards.js";
import { registerListHotTopics } from "./tools/listHotTopics.js";

// Load ./.env before any tool reads process.env. Client-provided env wins.
loadReaderEnv();

// Single source of truth: the published package version. A hardcoded string
// drifts and then the handshake reports a version nobody released.
const VERSION: string = (() => {
  try {
    const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    return (JSON.parse(raw) as { version?: string }).version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
})();

const server = new McpServer({
  name: "hotlens-mcp",
  version: VERSION,
  title: "HotLens MCP",
  websiteUrl: "https://hotlens.ai",
  icons: [{ src: "https://hotlens.ai/apple-touch-icon.png?v=2", mimeType: "image/png", sizes: ["180x180"] }],
});

registerListHotTopics(server);
registerListBoards(server);
registerGetHistory(server);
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
