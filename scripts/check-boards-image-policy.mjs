#!/usr/bin/env node
/**
 * Consistency check: live snapshot thumbnail hosts ∪ data-gate IMAGE_HOSTS,
 * each verified with a real image/* GET, compared against the committed
 * /boards img-src allowlist in site/_headers.
 *
 * Why this exists: the static CSP tests only prove the committed string is
 * minimal. They cannot catch a drift where the gate flips on, or upstream
 * starts serving thumbnails from a new CDN, while _headers silently keeps an
 * empty allowlist (or worse, gains an unapproved host). This script replays
 * that decision against live data and exits 1 on mismatch for CI.
 *
 * This script is intentionally NOT part of `npm test` (offline by default in
 * CI). Run it explicitly:
 *   npm run check:boards:images              # live snapshot, verify each host
 *   npm run check:boards:images -- --snapshot-file snapshot.json
 *   npm run check:boards:images -- --json    # machine-readable output
 *
 * Exit 1 = drift; exit 0 = committed allowlist matches the gate decision.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  parseGateReport,
  measuredHostsFromSnapshot,
  reviewPolicy,
} from "./lib/boards-image-policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://api.hotlens.ai/v1/snapshot";
const CATEGORIES = [
  "news", "tech", "ent", "community", "shopping",
  "finance", "government", "newspaper", "general",
];

const args = process.argv.slice(2);
const snapshotFileIdx = args.indexOf("--snapshot-file");
const SNAPSHOT_FILE = snapshotFileIdx >= 0 ? args[snapshotFileIdx + 1] : null;
const JSON_OUT = args.includes("--json");

function envelopeBoards(payload) {
  const inner = payload?.data;
  const boards = inner != null && typeof inner === "object" && !Array.isArray(inner)
    ? inner.boards
    : payload?.boards;
  return Array.isArray(boards) ? boards : [];
}

async function fetchSnapshotBoards() {
  const all = [];
  for (const category of CATEGORIES) {
    const response = await fetch(`${API}/${encodeURIComponent(category)}?boards=50`, {
      headers: { accept: "application/json", "User-Agent": "HotLens-Public-Check/1.0" },
    });
    if (!response.ok) throw new Error(`Snapshot request failed: HTTP ${response.status} (${category})`);
    const body = await response.json();
    all.push(...envelopeBoards(body));
  }
  return all;
}

/** Keep one example thumbnail URL per host for the image/* GET verification. */
function thumbnailsByHost(boards) {
  const map = new Map();
  for (const board of Array.isArray(boards) ? boards : []) {
    for (const item of Array.isArray(board?.items) ? board.items : []) {
      const thumbnail = typeof item?.thumbnail === "string" ? item.thumbnail.trim() : "";
      if (!thumbnail) continue;
      try {
        const url = new URL(thumbnail);
        if (url.protocol === "https:" && url.hostname && !map.has(url.hostname)) {
          map.set(url.hostname, url.href);
        }
      } catch {
        // Malformed URL: skip.
      }
    }
  }
  return map;
}

/** Verify one host with a real GET; require 2xx and an image/* content type. */
async function verifyHost(host, exampleUrl) {
  try {
    const response = await fetch(exampleUrl, { headers: { accept: "image/*" } });
    const contentType = response.headers.get("content-type") ?? "";
    response.body?.cancel?.();
    return { host, ok: response.ok && contentType.startsWith("image/"), contentType };
  } catch (error) {
    return { host, ok: false, contentType: "", error: error.message };
  }
}

async function main() {
  const report = readFileSync(join(ROOT, "docs/reports/HotLens-boards-data-gate-2026-12-04.md"), "utf8");
  const gate = parseGateReport(report);

  const boards = SNAPSHOT_FILE
    ? envelopeBoards(JSON.parse(readFileSync(SNAPSHOT_FILE, "utf8")))
    : await fetchSnapshotBoards();

  const measured = measuredHostsFromSnapshot(boards);
  const examples = thumbnailsByHost(boards);
  const verified = [];
  const failedVerification = [];
  for (const host of measured) {
    const result = await verifyHost(host, examples.get(host));
    if (result.ok) verified.push(host);
    else failedVerification.push(result);
  }

  const headers = readFileSync(join(ROOT, "site/_headers"), "utf8");
  const boardsBlock = headers.split("/boards\n")[1];
  if (!boardsBlock) throw new Error("/boards route block missing from site/_headers");
  const cspLine = boardsBlock.split("\n").find((line) => line.includes("Content-Security-Policy"));
  if (!cspLine) throw new Error("/boards CSP directive missing from site/_headers");

  const review = reviewPolicy({
    cspLine,
    enabled: gate.enabled,
    measuredHosts: verified,
    gateHosts: gate.gateHosts,
  });

  const result = {
    ok: review.ok,
    gateEnabled: gate.enabled,
    measuredHosts: measured,
    verifiedHosts: verified,
    failedVerification,
    committedHosts: review.committed,
    expectedHosts: review.expected,
    errors: review.errors,
  };

  if (JSON_OUT) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Gate enabled: ${gate.enabled}`);
    console.log(`Measured thumbnail hosts: ${measured.length ? measured.join(", ") : "(none)"}`);
    console.log(`Verified image/* hosts: ${verified.length ? verified.join(", ") : "(none)"}`);
    console.log(`Committed img-src hosts: ${review.committed.length ? review.committed.join(", ") : "(none)"}`);
    if (failedVerification.length) {
      for (const failure of failedVerification) {
        console.warn(`  verification failed: ${failure.host} (${failure.contentType || failure.error})`);
      }
    }
    if (review.ok) {
      console.log("OK: committed /boards img-src matches the gate decision.");
    } else {
      for (const error of review.errors) console.error(`  ${error}`);
    }
  }

  process.exitCode = review.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(`image policy check failed: ${error.message}`);
  process.exitCode = 1;
});
