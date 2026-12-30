/**
 * Fetch, safety, and normalization layer for the independent /boards page.
 *
 * Transport (`fetchCategory`) and manifest normalization (`normalizeSnapshot`)
 * stay separate: the controller calls fetch first, then normalizes the JSON.
 * Every field below is derived from the real snapshot or the public manifest;
 * missing fields are omitted rather than filled with guesses.
 */

export const PAGE_SIZE = 12;
export const SNAPSHOT_BASE = "https://api.hotlens.ai/v1/snapshot";

const text = (value) => (typeof value === "string" ? value.trim() : "");
const iso = (value) => {
  const raw = text(value);
  return raw && Number.isFinite(Date.parse(raw)) ? new Date(raw).toISOString() : undefined;
};

/**
 * Accept only plain HTTPS links with a hostname and no embedded credentials.
 * `javascript:`, `data:`, `mailto:`, relative paths, HTTP and unparseable
 * strings come back `undefined`, like a missing field.
 */
export function safeHttpsUrl(value) {
  try {
    const url = new URL(text(value));
    return url.protocol === "https:" && url.hostname && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

// A bare publisher URL can represent many unrelated ranked headlines.
export function isSourceHomepage(value) {
  const url = safeHttpsUrl(value);
  return !!url && new URL(url).origin + "/" === url;
}

export function filterItems(items, query) {
  const needle = text(query).toLocaleLowerCase();
  if (!needle) return items;
  return items.filter((item) =>
    `${item.title ?? ""} ${item.description ?? ""} ${item.platform ?? ""}`
      .toLocaleLowerCase()
      .includes(needle),
  );
}

function resolveEnvelope(payload) {
  if (payload == null || typeof payload !== "object" || Array.isArray(payload)) return {};
  const inner = payload.data;
  return inner != null && typeof inner === "object" && !Array.isArray(inner) ? inner : payload;
}

function manifestBoards(manifest) {
  return Array.isArray(manifest?.boards)
    ? manifest.boards
    : Array.isArray(manifest)
      ? manifest
      : [];
}

function normalizeInteractions(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string" && value.trim()) out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

// Match the original authority and path before URL parsing can normalize
// credentials, ports, backslashes or dot segments away.
const legacyArticles = new Map([
  ["Om4ejxvxEN", /^tieba\.baidu\.com\/hottopic\/browse\/hottopic$/],
  ["X12owXzvNV", /^www\.xueqiu\.com\/\d+\/\d+$/],
  ["YqoXVNzdOD", /^www\.nbd\.com\.cn\/articles\/\d{4}-\d{2}-\d{2}\/\d+\.html$/],
  ["x9oz0gndXb", /^epaper\.oeeee\.com\/epaper\/A\/html\/\d{4}-\d{2}\/\d{2}\/content_\d+\.htm$/],
]);

function articleUrl(value, hashid) {
  const raw = text(value);
  if (!raw.startsWith("http://")) return safeHttpsUrl(raw);
  const path = raw.slice("http://".length).split(/[?#]/, 1)[0];
  if (!legacyArticles.get(hashid)?.test(path) || /[\r\n\t]/.test(raw)) return undefined;
  if (hashid === "Om4ejxvxEN") {
    const ids = new URL(raw).searchParams.getAll("topic_id");
    if (ids.length !== 1 || !/^[1-9]\d*$/.test(ids[0])) return undefined;
  }
  return safeHttpsUrl(raw.replace(/^http:/, "https:"));
}

function normalizeItem(raw, board, ranked, position) {
  const title = text(raw?.title);
  const url = articleUrl(raw?.url, board.hashid);
  if (!title || !url) return undefined;

  const capturedAt = iso(board?.source_fetched_at);
  const item = { title, url, ...(capturedAt ? { capturedAt } : {}) };

  const description = text(raw?.description);
  if (description) item.description = description;

  const extra = text(raw?.extra);
  if (extra) item.extra = extra;

  const platform = text(raw?.platform);
  if (platform) item.platform = platform;

  const publishedAt = iso(raw?.published_at);
  if (publishedAt) item.publishedAt = publishedAt;

  const duration = Number(raw?.duration_sec);
  if (Number.isFinite(duration) && duration > 0) item.durationSec = duration;

  const interactions = normalizeInteractions(raw?.interactions);
  if (interactions) item.interactions = interactions;

  const thumbnail = safeHttpsUrl(raw?.thumbnail);
  if (thumbnail) item.thumbnail = thumbnail;

  // Rank comes from array position, only for boards the manifest marks ranked.
  // An upstream `rank` field is ignored for non-ranked publications.
  if (ranked) item.rank = position;

  return item;
}

// Compare the snapshot fields before trimming or URL normalization can erase
// differences. Object key order is immaterial, including for interaction counts.
function itemKey({ rank, ...fields }) {
  return JSON.stringify(fields, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value,
  );
}

function boardItems(board, ranked) {
  const unique = new Map();
  if (!Array.isArray(board.items)) return [];
  board.items.forEach((entry, index) => {
    const item = normalizeItem(entry, board, ranked, index + 1);
    if (!item) return;
    const key = itemKey(entry);
    const first = unique.get(key);
    if (!first) unique.set(key, item);
    else if (ranked) (first.alsoRanked ??= []).push(item.rank);
  });
  return [...unique.values()];
}

function freshness(board, capturedAt) {
  const availability = board?.availability;
  const status = typeof availability?.status === "string" ? availability.status : undefined;

  if (board?.stale === true || status === "stale") return "stale";
  if (
    board?.degraded === true ||
    availability?.degraded === true ||
    status === "degraded" ||
    status === "unavailable"
  ) {
    return "degraded";
  }
  if (status === "fresh") return "fresh";
  // Top-level brief shape: an explicit false stale/degraded pair plus a valid
  // captured time. A captured timestamp alone is not enough to claim fresh.
  if (capturedAt && board?.stale === false && board?.degraded === false) return "fresh";
  return "unknown";
}

/**
 * Join snapshot boards to the public manifest by hashid only. Boards absent
 * from the manifest are dropped; unknown internal fields never leak through.
 *
 * @param {object} payload - raw category snapshot, `{data:{boards}}` or flat.
 * @param {object|Array} manifest - Task 4 boards manifest.
 * @param {string} [category] - restrict joined boards to this vertical.
 */
export function normalizeSnapshot(payload, manifest, category) {
  const data = resolveEnvelope(payload);
  const manifestMap = new Map(manifestBoards(manifest).map((board) => [board.hashid, board]));
  const rawBoards = Array.isArray(data?.boards) ? data.boards : [];

  const boards = [];
  for (const rawBoard of rawBoards) {
    const meta = manifestMap.get(rawBoard?.hashid);
    if (!meta) continue;
    if (category && !(Array.isArray(meta.categories) ? meta.categories : []).includes(category)) {
      continue;
    }

    const capturedAt = iso(rawBoard?.source_fetched_at);
    const items = boardItems(rawBoard, meta.ranked === true);

    boards.push({
      hashid: meta.hashid,
      label: meta.label,
      name: meta.name,
      domain: meta.domain,
      categories: meta.categories,
      displayKind: meta.display_kind,
      ranked: meta.ranked === true,
      status: freshness(rawBoard, capturedAt),
      ...(capturedAt ? { capturedAt } : {}),
      items,
    });
  }

  return { boards };
}

/**
 * Fetch one vertical snapshot. Combines an internal timeout with an optional
 * caller-supplied abort signal; neither path leaves a pending timer behind.
 */
export async function fetchCategory(category, { fetchImpl = globalThis.fetch, timeoutMs = 10000, signal } = {}) {
  if (signal?.aborted) {
    const reason = signal.reason !== undefined ? signal.reason : new Error("The operation was aborted");
    return Promise.reject(reason);
  }
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("Snapshot request timeout")), timeoutMs);
  try {
    const response = await fetchImpl(
      `${SNAPSHOT_BASE}/${encodeURIComponent(category)}?boards=50`,
      { headers: { accept: "application/json" }, signal: controller.signal },
    );
    if (!response.ok) throw new Error(`Snapshot request failed: HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
