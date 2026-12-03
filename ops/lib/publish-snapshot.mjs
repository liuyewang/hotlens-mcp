// Publish through the Worker's authenticated R2 binding when configured.
// The KV path remains only as an explicit migration fallback.

export function usingR2(env = process.env) {
  return Boolean(env.HOTLENS_INGEST_URL && env.HOTLENS_INGEST_SECRET);
}

export async function readPreviousSnapshot({ source, env = process.env, fetchImpl = fetch, legacyGet }) {
  if (!usingR2(env)) {
    if (!legacyGet) throw new Error("legacy KV reader is not configured");
    const raw = await legacyGet(`snapshot:${source}:0`);
    return typeof raw === "string" ? JSON.parse(raw) : raw;
  }
  const base = env.HOTLENS_INGEST_URL.replace(/\/+$/, "");
  const response = await fetchImpl(`${base}/admin/snapshot/${source}`, {
    headers: { authorization: `Bearer ${env.HOTLENS_INGEST_SECRET}`, accept: "application/json" },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`R2 last-good ${source} → HTTP ${response.status}`);
  return await response.json();
}

export async function publishSnapshot({ source, payload, env = process.env, fetchImpl = fetch, legacyPut }) {
  if (!usingR2(env)) {
    if (!legacyPut) throw new Error("legacy KV publisher is not configured");
    await legacyPut(`snapshot:${source}:0`, JSON.stringify(payload));
    return { mode: "kv" };
  }

  const base = env.HOTLENS_INGEST_URL.replace(/\/+$/, "");
  const response = await fetchImpl(`${base}/admin/snapshot/${source}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.HOTLENS_INGEST_SECRET}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`R2 ingest ${source} → HTTP ${response.status}: ${text.slice(0, 200)}`);
  let result;
  try { result = JSON.parse(text); } catch { throw new Error("R2 ingest returned non-JSON success"); }
  if (result.stored !== true) throw new Error("R2 ingest did not confirm durable storage");
  return { mode: "r2", result };
}
