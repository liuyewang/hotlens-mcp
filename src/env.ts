import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Minimal .env loader, no dependency.
 *
 * Reads ./.env from the current working directory and fills only variables that
 * are not already set. That order matters: an MCP client passes env vars
 * directly, and those must always win over a local file.
 */
export function loadDotEnv(fileName = ".env"): void {
  let raw: string;
  try {
    raw = readFileSync(resolve(process.cwd(), fileName), "utf8");
  } catch {
    return;
  }

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;

    const key = trimmed.slice(0, eq).trim();
    if (!key || key in process.env) continue;

    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}
