import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("webhook stats job rebuilds R2 dates and preserves pre-migration KV history", async t => {
  const requests: Array<{ method: string | undefined; path: string; authorization: string | undefined }> = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    requests.push({ method: request.method, path: url.pathname + url.search, authorization: request.headers.authorization });
    const date = url.searchParams.get("date");
    response.setHeader("content-type", "application/json");
    if (url.pathname === "/wh/stats") {
      response.end(JSON.stringify({
        date,
        total: 7,
        distinct_boards: 1,
        cost_yuan: 0.07,
        boards: [],
        storage: "legacy-kv",
        live: false,
      }));
      return;
    }
    response.end(JSON.stringify({
      stored: request.method === "POST",
      date,
      total: 2,
      distinct_boards: 1,
      cost_yuan: 0.02,
      boards: [],
      storage: "r2-daily-aggregate",
      live: false,
    }));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const directory = mkdtempSync(join(tmpdir(), "hotlens-stats-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const out = join(directory, "daily.jsonl");
  async function run(date: string) {
    const child = spawn(process.execPath, ["ops/webhook-stats.mjs", "--date", date, "--out", out], {
      env: {
        ...process.env,
        HOTLENS_INGEST_URL: `http://127.0.0.1:${address && typeof address === "object" ? address.port : ""}`,
        HOTLENS_INGEST_SECRET: "test-ingest-secret",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", chunk => { stderr += chunk; });
    const status = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", resolve);
    });
    assert.equal(status, 0, stderr);
  }

  await run("2026-12-03");
  await run("2026-12-02");
  assert.deepEqual(requests, [
    {
      method: "POST",
      path: "/admin/webhook-stats/rebuild?date=2026-12-03",
      authorization: "Bearer test-ingest-secret",
    },
    {
      method: "GET",
      path: "/wh/stats?date=2026-12-02",
      authorization: undefined,
    },
  ]);
  const archived = readFileSync(out, "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.equal(archived.length, 2);
  assert.equal(archived[0].payload.stored, true);
  assert.equal(archived[0].payload.storage, "r2-daily-aggregate");
  assert.equal(archived[1].payload.total, 7);
  assert.equal(archived[1].payload.storage, "legacy-kv");
  assert.ok(archived.every(row => Number.isFinite(Date.parse(row.recorded_at))));
});
