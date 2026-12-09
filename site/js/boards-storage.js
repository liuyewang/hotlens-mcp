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

const SESSION_ONLY_MESSAGE = "Saved for this session only; browser storage is unavailable.";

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

function snapshotFrom(snapshot) {
  const out = {};
  for (const field of SNAPSHOT_FIELDS) {
    const value = snapshot?.[field];
    if (value == null || value === "") continue;
    out[field] = value;
  }
  return out;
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
      const url = safeHttpsUrl(record?.url);
      if (!url) continue;
      map.set(url, { ...record, url });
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
    const url = safeHttpsUrl(snapshot?.url);
    const title = text(snapshot?.title);
    if (!url || !title) return undefined;

    const record = {
      title,
      url,
      ...(text(snapshot?.platform) ? { platform: text(snapshot.platform) } : {}),
      snapshot: snapshotFrom(snapshot),
      savedAt: clock(),
    };
    if (snapshot?.capturedAt) record.capturedAt = snapshot.capturedAt;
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
