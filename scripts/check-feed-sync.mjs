import { auditFeeds } from "./lib/feed-sync.mjs";

const result = await auditFeeds(path => fetch("https://api.hotlens.ai" + path, {
  signal: AbortSignal.timeout(12000), redirect: "error",
  headers: { "User-Agent": "HotLens-Public-Check/1.0" },
}));
if (result.missing.length) console.warn("No edition:", result.missing.join(", "));
for (const error of result.errors) console.error(error);
if (result.errors.length) process.exitCode = 1;
else console.log("Both RSS feeds match the %d available editions", 7 - result.missing.length);
