import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Minimal .env loader, no dependency.
 *
 * Reads ./.env from the current working directory and fills only variables that
 * are not already set. That order matters: an MCP client passes env vars
 * directly, and those must always win over a local file.
 */
export function loadDotEnv(fileName = ".env", allowed?: ReadonlySet<string>): void {
  let raw: string;
  try {
    raw = readFileSync(resolve(process.cwd(), fileName), "utf8");
  } catch {
    return;
  }

  for (const [key, value] of envEntries(raw)) {
    if (allowed && !allowed.has(key)) continue;
    if (!(key in process.env)) process.env[key] = value;
  }
}

/** The stdio server shares a working directory with unrelated tools and publisher jobs. */
export function loadReaderEnv(fileName = ".env"): void {
  loadDotEnv(fileName, new Set([
    "HOTLENS_LLM_API_KEY", "HOTLENS_LLM_BASE_URL", "HOTLENS_LLM_MODEL",
    "HOTLENS_CACHE_TTL_SECONDS", "HOTLENS_REQUEST_TIMEOUT_MS", "HOTLENS_SOFT_DEADLINE_MS",
    "HOTLENS_ARCHIVE_DIR", "HOTLENS_BRIEF_DIR", "HOTLENS_CATALOGUE_PATH", "HOTLENS_SNAPSHOT_CACHE_DIR",
  ]));
}

/** Parse simple assignments only. Never evaluate shell commands. */
export function* envEntries(raw: string): Generator<[string, string]> {
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim().replace(/^export\s+/, "");
    if (!trimmed || trimmed.startsWith("#")) continue;

    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;

    const key = trimmed.slice(0, eq).trim();
    if (!key) continue;

    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    yield [key, value];
  }
}
