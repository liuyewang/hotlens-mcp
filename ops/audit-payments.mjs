// Run on demand with the test service's bearer secret piped to stdin.
// Never accept an endpoint from an argument or follow a redirect with credentials.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export async function summarizePayments(fetchPage) {
  const seen = new Set();
  const totals = { scanned: 0, counts: {}, attention: [] };
  let cursor;
  do {
    const page = await fetchPage(cursor);
    if (!Number.isInteger(page.scanned) || page.scanned < 0 || page.scanned > 5 ||
        !Array.isArray(page.attention) || page.attention.length > page.scanned ||
        !(page.cursor === null || (typeof page.cursor === "string" && page.cursor.length > 0 && page.cursor.length <= 4096)) ||
        seen.has(page.cursor)) throw Error("Invalid audit page");
    seen.add(page.cursor);
    let sum = 0;
    for (const [reason, count] of Object.entries(page.counts)) {
      if (!/^[a-z][a-z_]{0,48}$/.test(reason) || !Number.isInteger(count) || count < 1) throw Error("Invalid count");
      sum += count;
      totals.counts[reason] = (totals.counts[reason] ?? 0) + count;
    }
    if (sum !== page.scanned || sum - (page.counts.refunded ?? 0) - (page.counts.paid_accepted ?? 0) !== page.attention.length) {
      throw Error("Incomplete results");
    }
    for (const { suffix, reason } of page.attention) {
      if (!(suffix === null || /^[a-f0-9]{10}$/.test(suffix)) || !Object.hasOwn(page.counts, reason)) throw Error("Invalid exception");
      totals.attention.push({ suffix, reason });
    }
    totals.scanned += sum;
    cursor = page.cursor;
  } while (cursor);
  return totals;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.stdin.isTTY) throw Error("Use a pipe");
    const secret = readFileSync(0, "utf8").trim();
    if (!/^[a-f0-9]{64}$/.test(secret)) throw Error("Invalid credential");
    const report = await summarizePayments(async cursor => {
      const headers = { Authorization: "Bearer " + secret };
      if (cursor) headers["X-Audit-Cursor"] = cursor;
      const res = await fetch("https://hotlens-payments-test.indie-utility-lab.workers.dev/audit-batch",
        { headers, method: "POST", redirect: "error", signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw Error("Failed audit");
      return res.json();
    });
    console.log(JSON.stringify(report));
    if (!report.scanned || report.attention.length) process.exitCode = 2;
  } catch {
    console.error("Payment audit incomplete. Check the test credential, deployment and provider status.");
    process.exitCode = 1;
  }
}
