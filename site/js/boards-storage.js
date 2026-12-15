/**
 * Versioned, memory-first favorites with localStorage backing.
 *
 * The runtime source of truth is a `Map` keyed by the validated original HTTPS
 * URL. localStorage is best-effort: any read, parse, or write exception marks
 * the store session-only and announces the warning without throwing. Only
 * public display fields are persisted; image URLs, snapshot binaries and any
 * account identifiers are stripped. There is no account backend and no
 * cross-device sync.
 */

import { safeHttpsUrl } from "./boards-api.js";

export const FAVORITES_STORAGE_KEY = "hotlens.boards.favorites.v1";

export const SESSION_ONLY_MESSAGE = "Saved for this session only; browser storage is unavailable.";

const SNAPSHOT_FIELDS = [
  "description",
  "extra",
  "platform",
  "publishedAt",
  "capturedAt",
  "durationSec",
  "interactions",
];

const text = (value) => (typeof value === "string" ? value.trim() : "");

function snapshotFrom(source) {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};
  const out = {};
  for (const field of SNAPSHOT_FIELDS) {
    const value = source[field];
    if (value == null || value === "") continue;
    out[field] = value;
  }
  return out;
}

/**
 * Whitelist one raw record for both hydration and new saves. Only approved
 * fields survive; missing/invalid title or URL drops the record. Hydration
 * additionally requires a savedAt; a non-object snapshot sanitizes to `{}`.
 */
function sanitizeRecord(raw, { requireSavedAt }) {
  const url = safeHttpsUrl(raw?.url);
  const title = text(raw?.title);
  if (!url || !title) return undefined;

  const savedAt = text(raw?.savedAt) || undefined;
  if (requireSavedAt && !savedAt) return undefined;

  const nested =
    raw?.snapshot && typeof raw.snapshot === "object" && !Array.isArray(raw.snapshot)
      ? raw.snapshot
      : null;
  const record = {
    title,
    url,
    ...(text(raw?.platform) ? { platform: text(raw.platform) } : {}),
    snapshot: snapshotFrom(nested ?? raw),
  };
  if (savedAt) record.savedAt = savedAt;
  if (raw?.capturedAt) record.capturedAt = raw.capturedAt;
  return record;
}

export function createFavoritesStore(deps = {}) {
  const storageImpl = deps.storage ?? globalThis.localStorage;
  const statusElement = deps.statusElement ?? null;
  const clock = deps.clock ?? (() => new Date().toISOString());

  const map = new Map();
  let persistent = false;

  const announce = (message) => {
    if (statusElement) statusElement.textContent = message;
  };

  function hydrate() {
    let records = [];
    try {
      if (!storageImpl || typeof storageImpl.getItem !== "function") {
        throw new Error("Storage unavailable");
      }
      const raw = storageImpl.getItem(FAVORITES_STORAGE_KEY);
      if (raw != null) {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) throw new Error("Favorites storage is not an array");
        records = parsed;
      }
      persistent = true;
    } catch {
      persistent = false;
      announce(SESSION_ONLY_MESSAGE);
      records = [];
    }

    for (const record of records) {
      const sanitized = sanitizeRecord(record, { requireSavedAt: true });
      if (sanitized) map.set(sanitized.url, sanitized);
    }
  }

  function persist() {
    if (!persistent) return;
    try {
      if (!storageImpl || typeof storageImpl.setItem !== "function") {
        throw new Error("Storage unavailable");
      }
      storageImpl.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([...map.values()]));
    } catch {
      persistent = false;
      announce(SESSION_ONLY_MESSAGE);
    }
  }

  function buildRecord(snapshot) {
    const record = sanitizeRecord(snapshot, { requireSavedAt: false });
    if (!record) return undefined;
    record.savedAt = clock();
    return record;
  }

  function toggle(snapshot) {
    const url = safeHttpsUrl(snapshot?.url);
    if (!url || !text(snapshot?.title)) return "invalid";

    if (map.has(url)) {
      map.delete(url);
      persist();
      return "removed";
    }

    const record = buildRecord(snapshot);
    if (!record) return "invalid";
    map.set(url, record);
    persist();
    return "saved";
  }

  function list() {
    return [...map.values()].sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
  }

  function has(url) {
    const normalized = safeHttpsUrl(url);
    return map.has(normalized ?? url);
  }

  function clear(confirmed) {
    if (confirmed !== true) return;
    map.clear();
    persist();
  }

  hydrate();

  return {
    list,
    has,
    toggle,
    clear,
    get persistent() {
      return persistent;
    },
  };
}
