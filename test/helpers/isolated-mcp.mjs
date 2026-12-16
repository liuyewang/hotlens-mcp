import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// A tool call writes local history. Keep both the working directory and home
// independent of the operator's .env, daily archive, catalogue and cache.
export function startIsolatedMcp() {
  const home = mkdtempSync(join(tmpdir(), "hotlens-stdio-"));
  process.once("exit", () => rmSync(home, { recursive: true, force: true }));
  return spawn(process.execPath, [fileURLToPath(new URL("../../dist/index.js", import.meta.url))], {
    cwd: home,
    env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH },
    stdio: ["pipe", "pipe", "inherit"],
  });
}
