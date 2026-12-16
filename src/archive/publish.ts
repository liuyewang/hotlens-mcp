import { lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { envEntries } from "../env.js";

// The installed archive job runs under launchd without a login shell.
// Use one complete pair. Never combine a shell token with an unrelated account.
function credentials(): { token?: string; account?: string } {
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const account = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  if (token && account) return { token, account };
  const file = join(process.env.HOME || homedir(), ".hotlens", "cf.env");
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return {};
  if (!stat.isFile() || (stat.mode & 0o077) || (process.getuid && stat.uid !== process.getuid())) {
    throw new Error("Expected a private, user-owned ~/.hotlens/cf.env (0600)");
  }
  const local = new Map(envEntries(readFileSync(file, "utf8")));
  const pair = { token: local.get("CF_TOKEN")?.trim(), account: local.get("CLOUDFLARE_ACCOUNT_ID")?.trim() };
  if (Boolean(pair.token) !== Boolean(pair.account)) {
    throw new Error("Incomplete Cloudflare configuration in ~/.hotlens/cf.env: expected CF_TOKEN and CLOUDFLARE_ACCOUNT_ID");
  }
  if ((token && token !== pair.token) || (account && account !== pair.account)) {
    throw new Error("Cloudflare credential conflict: supply a matching pair or use ~/.hotlens/cf.env");
  }
  return pair;
}

/**
 * Push the brief to the Worker's KV so api.hotlens.ai/brief can serve it.
 *
 * Optional on purpose: the archive is useful without it, and a machine that
 * has no Cloudflare token should still produce a brief rather than fail.
 */
export async function publishBrief(day: { date: string; generated_at: string; model: string; boards: unknown[] }): Promise<void> {
  const { token, account } = credentials();
  const namespace = process.env.HOTLENS_BRIEF_KV_ID?.trim() || "21ecc4bba8ce4154af601fa04a694239";

  if (!token || !account) {
    console.log("[hotlens brief] not published: no Cloudflare credential pair configured");
    return;
  }

  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces/${namespace}/values/${encodeURIComponent(`brief:${day.date}`)}`,
    {
      method: "PUT",
      signal: AbortSignal.timeout(30_000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "text/plain" },
      body: JSON.stringify(day),
    },
  );

  if (!res.ok) {
    throw new Error(`Brief publication failed (HTTP ${res.status})`);
  }
  // A missing acknowledgement leaves the write outcome unknown. Never echo the response.
  const receipt: unknown = await res.json().catch(() => null);
  if (!receipt || typeof receipt !== "object" || !("success" in receipt) || receipt.success !== true) {
    throw new Error(`Brief publication unconfirmed (HTTP ${res.status}). Check KV before retrying.`);
  }
  console.log(`[hotlens brief] published brief:${day.date} to KV acknowledged_at=${new Date().toISOString()}`);
}
