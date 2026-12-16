import { readFileSync } from "node:fs";
import { auditPublicData } from "./lib/public-health.mjs";

const registry = JSON.parse(readFileSync(new URL("../registry/boards.json", import.meta.url)));
async function request(path) {
  const response = await fetch("https://api.hotlens.ai" + path, {
    signal: AbortSignal.timeout(12000), redirect: "error",
    headers: { "User-Agent": "HotLens-Public-Check/1.0" },
  });
  if (!response.ok) throw Object.assign(Error("HTTP " + response.status), { status: response.status });
  return response.json();
}

async function read(path) {
  try {
    return await request(path);
  } catch (error) {
    if (error.status < 500 || error instanceof SyntaxError) throw error;
    // Retry a transport failure or 5xx once. Do not conceal missing dates.
    await new Promise(resolve => setTimeout(resolve, 1000));
    return request(path);
  }
}

const errors = await auditPublicData(registry, read);
for (const error of errors) console.error(error);
if (errors.length) process.exitCode = 1;
else console.log("Latest brief, seven dated editions and %d boards verified", registry.boards.length);
