#!/usr/bin/env node
/**
 * Release smoke against the published npm artifact (not local `dist`).
 *
 * Usage:
 *   node ops/npm-smoke.mjs <version>   # e.g. 0.9.0, 0.10.0, latest
 *
 * Spawns `npx -y hotlens-mcp@<version>` over raw newline-delimited JSON-RPC
 * stdio, then asserts, in order:
 *   1. the five registered tool names
 *   2. `list_boards` reports 34 curated boards and exactly one Pinduoduo match
 *   3. the discovered Pinduoduo board reads without an error and returns items
 *   4. the English news path returns items and an explicit `brief_note`
 *
 * Isolation: the catalogue / brief / snapshot-cache / archive stores are all
 * redirected into a throwaway temp root so the smoke neither reads nor writes
 * the caller's own `~/.hotlens` cache. The child process runs with that
 * throwaway root as its working directory (not the caller's home directory).
 * The English brief the note depends on is fetched from the real
 * `GET https://api.hotlens.ai/brief` endpoint and written in the on-disk
 * BriefDay format; nothing here invents a translation or a headline.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { checkBoardReading } from "./lib/check-board-reading.mjs";
import { mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const version = process.argv[2] ?? "latest";
const API_BASE = process.env.HOTLENS_SMOKE_API_BASE || "https://api.hotlens.ai";

const tmpRoot = join(tmpdir(), `hotlens-smoke-${randomUUID()}`);
const briefDir = process.env.HOTLENS_SMOKE_BRIEF_DIR || join(tmpRoot, "briefs");
const snapshotDir = join(tmpRoot, "snapshots");
const archiveDir = join(tmpRoot, "archive");
const cataloguePath = join(tmpRoot, "boards.json");
mkdirSync(briefDir, { recursive: true });
mkdirSync(snapshotDir, { recursive: true });
mkdirSync(archiveDir, { recursive: true });

// Store the public edition intact so the test includes original capture times and corrections.
async function prepareBrief() {
  const existing = readdirSync(briefDir).filter((n) => /^\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort();
  // Reuse only when an explicit brief dir was supplied; the default throwaway
  // root starts empty, so a stale caller brief can never leak into the smoke.
  if (existing.length > 0) return JSON.parse(readFileSync(join(briefDir, existing.at(-1)), "utf8"));

  const res = await fetch(`${API_BASE}/brief`, {
    headers: { accept: "application/json", "User-Agent": "HotLens-Public-Check/1.0" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`GET /brief returned HTTP ${res.status}`);
  const live = await res.json();
  if (!live || !/^\d{4}-\d{2}-\d{2}$/.test(live.date) || !Array.isArray(live.boards)) {
    throw new Error("GET /brief returned an unexpected shape");
  }

  writeFileSync(join(briefDir, `${live.date}.json`), JSON.stringify(live));
  return live;
}

const edition = await prepareBrief();
const checks = Object.entries({
  weibo: "KqndgxeLl9", douyin: "DpQvNABoNE", zhihu: "mproPpoq6O", bilibili: "74KvxwokxM",
});

function nextBoard(index) {
  if (index === checks.length) return finish();
  send({
    jsonrpc: "2.0", id: 6 + index, method: "tools/call",
    params: { name: "list_hot_topics", arguments: { board: checks[index][1], lang: "en", limit: 20 } },
  });
}

const child = spawn("npx", ["-y", `hotlens-mcp@${version}`], {
  cwd: tmpRoot,
  stdio: ["pipe", "pipe", "pipe"],
  env: {
    ...process.env,
    HOTLENS_CATALOGUE_PATH: cataloguePath,
    HOTLENS_BRIEF_DIR: briefDir,
    HOTLENS_SNAPSHOT_CACHE_DIR: snapshotDir,
    HOTLENS_ARCHIVE_DIR: archiveDir,
  },
});

const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);

let buffer = "";
let discovered;
let finished = false;
const timeout = setTimeout(() => finish(new Error("npm smoke timed out after 120s")), 120000);

function finish(error) {
  if (finished) return;
  finished = true;
  clearTimeout(timeout);
  try {
    child.kill();
  } catch {}
  rmSync(tmpRoot, { recursive: true, force: true });
  if (error) {
    console.error(`RELEASE SMOKE FAILED: hotlens-mcp@${version}`);
    console.error(error instanceof Error ? error.stack || error.message : String(error));
    process.exitCode = 1;
    return;
  }
  console.log(`RELEASE SMOKE PASSED: hotlens-mcp@${version}`);
}

child.on("error", finish);
child.stderr.on("data", (chunk) => process.stderr.write(`[child] ${chunk}`));

child.stdout.on("data", (chunk) => {
  buffer += chunk;
  const lines = buffer.split("\n");
  buffer = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    try {
      handle(message);
    } catch (err) {
      finish(err);
    }
  }
});

function handle(message) {
  if (message.id === 1) {
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  } else if (message.id === 2) {
    assert.deepEqual(
      message.result.tools.map((tool) => tool.name).sort(),
      [
        "cross_platform_view",
        "explain_topic",
        "get_history",
        "list_boards",
        "list_hot_topics",
      ],
    );
    send({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "list_boards", arguments: { query: "pinduoduo", limit: 20 } },
    });
  } else if (message.id === 3) {
    const payload = JSON.parse(message.result.content[0].text);
    assert.equal(payload.total_boards, 34);
    assert.equal(payload.total_matching, 1);
    discovered = payload.boards[0].hashid;
    send({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "list_hot_topics", arguments: { board: discovered, limit: 3 } },
    });
  } else if (message.id === 4) {
    assert.notEqual(message.result.isError, true);
    const payload = JSON.parse(message.result.content[0].text);
    assert.ok(payload.count > 0, "discovered board returned no items");
    send({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "list_hot_topics", arguments: { category: "news", lang: "en", limit: 8 } },
    });
  } else if (message.id === 5) {
    assert.notEqual(message.result.isError, true);
    const payload = JSON.parse(message.result.content[0].text);
    assert.ok(Array.isArray(payload.items) && payload.items.length);
    assert.match(payload.brief_note ?? "", /brief|untranslated/i);
    nextBoard(0);
  } else if (message.id >= 6 && message.id < 6 + checks.length) {
    assert.notEqual(message.result.isError, true);
    const [platform, hashid] = checks[message.id - 6];
    const payload = JSON.parse(message.result.content[0].text);
    assert.equal(payload.board.hashid, hashid);
    assert.equal(payload.count, payload.items.length);
    assert.ok(payload.items.every(row => row.board_hashid === hashid));
    console.log(platform, checkBoardReading(edition, platform, payload.items));
    nextBoard(message.id - 5);
  }
}

send({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "hotlens-release-smoke", version: "1.0" },
  },
});
