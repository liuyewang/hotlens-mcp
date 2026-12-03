#!/usr/bin/env node
/**
 * Rebuild recent UTC-day webhook aggregates from immutable R2 deliveries and
 * append validated results to a local JSONL archive. Delivery bodies are kept
 * for seven days, hence the seven-day repair window. Dates before R2 activation
 * remain on the historical KV ledger and must never be rebuilt as false zeroes.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const R2_STATS_START = "2026-12-03";

function argument(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function validDate(date) {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

const baseUrl = (process.env.HOTLENS_INGEST_URL ?? "https://api.hotlens.ai").replace(/\/+$/, "");
const secret = process.env.HOTLENS_INGEST_SECRET;
const days = Number(argument("days", "7"));
if (!Number.isInteger(days) || days < 1 || days > 7) throw new Error("--days must be an integer from 1 to 7");
const requestedDate = argument("date", null);
if (requestedDate && !validDate(requestedDate)) throw new Error("--date must be a valid UTC YYYY-MM-DD value");
const dates = requestedDate
  ? [requestedDate]
  : Array.from({ length: days }, (_, offset) => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10));
if (dates.some(date => date >= R2_STATS_START) && !secret) throw new Error("HOTLENS_INGEST_SECRET is required for R2 rebuilds");
const output = argument("out", join(homedir(), ".hotlens", "webhook-daily.jsonl"));
mkdirSync(dirname(output), { recursive: true });

let failures = 0;
for (const date of dates) {
  const useR2 = date >= R2_STATS_START;
  try {
    const response = await fetch(
      useR2 ? `${baseUrl}/admin/webhook-stats/rebuild?date=${date}` : `${baseUrl}/wh/stats?date=${date}`,
      {
        method: useR2 ? "POST" : "GET",
        headers: useR2 ? { authorization: `Bearer ${secret}` } : {},
        signal: AbortSignal.timeout(120000),
      },
    );
    const payload = await response.json();
    const valid = useR2
      ? payload.stored === true && payload.storage === "r2-daily-aggregate"
      : payload.storage === "legacy-kv";
    if (!response.ok || payload.date !== date || !valid) {
      throw new Error(`HTTP ${response.status}: ${JSON.stringify(payload)}`);
    }
    const record = { recorded_at: new Date().toISOString(), payload };
    appendFileSync(output, `${JSON.stringify(record)}\n`);
    console.log(JSON.stringify({ date, total: payload.total, distinct_boards: payload.distinct_boards, storage: payload.storage, generated_at: payload.generated_at }));
  } catch (error) {
    failures += 1;
    console.error(`[${new Date().toISOString()}] skip ${date}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

if (failures) process.exitCode = 1;
