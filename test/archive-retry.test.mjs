import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

test("a failed same-day archive run leaves the last good snapshot intact", async t => {
  const root = mkdtempSync(join(tmpdir(), "hotlens-retry-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, new Date().toISOString().slice(0, 10) + ".json");
  const saved = JSON.stringify({ platforms: { weibo: [{ title: "original" }] } });
  writeFileSync(file, saved);
  const stub = join(root, "stub.mjs");
  writeFileSync(stub, "globalThis.fetch = async () => Response.json({error:true,msg:'offline'}, {status:503});");
  const cli = fileURLToPath(new URL("../src/archive/cli.ts", import.meta.url));
  await assert.rejects(promisify(execFile)(process.execPath,
    ["--import", import.meta.resolve("tsx"), "--import", stub, cli, "--from-api", "--no-brief"], {
      cwd: root, env: { HOME: root, HOTLENS_ARCHIVE_DIR: root, TZ: "UTC" },
    }), e => e.code === 1 && /captured nothing/.test(e.stderr));
  assert.equal(readFileSync(file, "utf8"), saved);
});
