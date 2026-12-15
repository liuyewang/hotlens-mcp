/**
 * Page controller for the independent /boards route.
 *
 * Owns the category, selected board, search query, visible window and error
 * state. Category changes start a new snapshot request and abort the previous
 * one; platform selection reuses boards already loaded. Only category and
 * selected board are written to the URL — the search term stays session-local.
 */

import { PAGE_SIZE, SNAPSHOT_BASE, fetchCategory, normalizeSnapshot } from "./boards-api.js";
import { visibleItems, renderBoard } from "./boards-view.js";
import { createFavoritesStore, SESSION_ONLY_MESSAGE } from "./boards-storage.js";
import { shareOrCopy } from "./boards-share.js";

const DEFAULT_CATEGORY = "ent";

function isAbortError(error) {
  return error?.name === "AbortError" || /abort/i.test(error?.message ?? "");
}

function readUrlParams(locationImpl) {
  const params = new URLSearchParams(locationImpl?.search ?? "");
  return {
    category: params.get("category") || DEFAULT_CATEGORY,
    boardHash: params.get("board"),
  };
}

export function createBoardsController(documentImpl, options = {}) {
  const manifest = options.manifest ?? [];
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const historyImpl = options.history
    ?? (typeof globalThis.history !== "undefined" ? globalThis.history : { replaceState() {} });
  const initial = options.params ?? readUrlParams(options.location);

  const state = {
    category: initial.category,
    boardHash: initial.boardHash,
    query: "",
    visibleCount: PAGE_SIZE,
    favoritesOnly: false,
    boards: [],
    status: "loading",
    error: null,
  };

  let abortController = null;

  const elements = {
    search: documentImpl.getElementById("board-search"),
    status: documentImpl.getElementById("board-status"),
    list: documentImpl.getElementById("board-list"),
    loadMore: documentImpl.getElementById("load-more"),
    categoryRow: documentImpl.getElementById("category-chips"),
    platformRow: documentImpl.getElementById("platform-chips"),
    heading: documentImpl.getElementById("board-heading"),
    meta: documentImpl.getElementById("board-meta"),
    retryArea: documentImpl.getElementById("board-retry"),
    favoritesButton: documentImpl.getElementById("board-favorites"),
  };

  const favoritesStore =
    options.favoritesStore ??
    createFavoritesStore({
      storage: options.storage,
      statusElement: elements.status,
      confirm: options.confirmImpl,
    });

  const fallbackRoot = documentImpl.createElement("div");
  fallbackRoot.className = "board-share-fallback";
  if (documentImpl.body) documentImpl.body.appendChild(fallbackRoot);

  function currentBoards() {
    if (!state.boardHash) return state.boards;
    return state.boards.filter((board) => board.hashid === state.boardHash);
  }

  function syncUrl() {
    const params = new URLSearchParams();
    params.set("category", state.category);
    if (state.boardHash) params.set("board", state.boardHash);
    historyImpl.replaceState(state, "", `/boards?${params.toString()}`);
  }

  function renderCategoryChips() {
    const row = elements.categoryRow;
    if (!row) return;
    row.replaceChildren();
    for (const category of manifest.categories ?? []) {
      const button = documentImpl.createElement("button");
      button.type = "button";
      button.className = "chip";
      button.textContent = category.label;
      button.setAttribute("aria-pressed", String(category.id === state.category));
      button.addEventListener("click", () => setCategory(category.id));
      row.appendChild(button);
    }
  }

  function renderPlatformChips() {
    const row = elements.platformRow;
    if (!row) return;
    row.replaceChildren();
    for (const board of state.boards) {
      const button = documentImpl.createElement("button");
      button.type = "button";
      button.className = "chip";
      button.textContent = board.label;
      button.setAttribute("aria-pressed", String(board.hashid === state.boardHash));
      button.addEventListener("click", () => selectBoard(board.hashid));
      row.appendChild(button);
    }
  }

  function renderHeading() {
    const selected = currentBoards()[0];
    if (elements.heading) {
      elements.heading.textContent = state.favoritesOnly
        ? "Saved on this browser"
        : selected
          ? selected.label
          : "Boards";
    }
    if (elements.meta) {
      elements.meta.replaceChildren();
      if (state.favoritesOnly) {
        elements.meta.textContent = "Saved locally on this browser; not synced across devices.";
      } else if (selected) {
        elements.meta.textContent = selected.capturedAt ? `Captured ${selected.capturedAt}` : "";
      }
    }
  }

  function renderEmptyMessage(list, message) {
    const note = documentImpl.createElement("p");
    note.className = "board-empty";
    note.textContent = message;
    list.appendChild(note);
  }

  function renderList() {
    const list = elements.list;
    if (!list) return;
    list.replaceChildren();

    if (state.status === "error") {
      renderEmptyMessage(list, "Could not load this category.");
      return;
    }

    if (state.favoritesOnly) {
      renderFavorites(list);
      return;
    }

    const boards = currentBoards();
    const matched = boards.flatMap((board) =>
      visibleItems(board.items, state.query, state.visibleCount).map((item) => ({ board, item })),
    );

    if (state.query && matched.length === 0) {
      renderEmptyMessage(list, "No results in this board");
      const reset = documentImpl.createElement("button");
      reset.type = "button";
      reset.textContent = "Clear search";
      reset.addEventListener("click", () => setQuery(""));
      list.appendChild(reset);
      return;
    }

    if (!state.query && boards.length === 0) {
      renderEmptyMessage(list, "No items in this snapshot");
      return;
    }

    for (const board of boards) {
      const items = visibleItems(board.items, state.query, state.visibleCount);
      items.forEach((item, itemIndex) => {
        list.appendChild(renderBoard(documentImpl, board, item, itemIndex, cardActions(item)));
      });
    }
  }

  function cardActions(item) {
    return {
      isFavorite: (url) => favoritesStore.has(url),
      onToggle: (snapshot) => {
        favoritesStore.toggle(snapshot);
        renderAll();
      },
      onShare: (target) => {
        shareOrCopy(target, {
          navigatorImpl: options.navigatorImpl ?? globalThis.navigator,
          statusElement: elements.status,
          fallbackRoot,
          documentImpl,
          selection: options.selection,
        }).catch(() => {});
      },
    };
  }

  function renderFavorites(list) {
    const records = favoritesStore.list();
    if (records.length === 0) {
      renderEmptyMessage(list, "No saved items on this browser yet.");
      return;
    }
    records.forEach((record, index) => {
      const displayItem = {
        ...(record.snapshot ?? {}),
        title: record.title,
        url: record.url,
        platform: record.platform ?? record.snapshot?.platform,
      };
      const syntheticBoard = {
        hashid: `saved-${index}`,
        label: record.platform ?? "Saved",
        ranked: false,
        status: "unknown",
        capturedAt: record.capturedAt,
        items: [displayItem],
      };
      const card = renderBoard(
        documentImpl,
        syntheticBoard,
        displayItem,
        index,
        cardActions(displayItem),
      );
      const note = documentImpl.createElement("p");
      note.className = "board-saved-note";
      note.textContent = `Saved on this browser · ${record.savedAt}`;
      card.appendChild(note);
      list.appendChild(card);
    });
  }

  function renderStatusLine() {
    const status = elements.status;
    if (!status) return;
    if (!favoritesStore.persistent) {
      status.textContent = SESSION_ONLY_MESSAGE;
      return;
    }
    if (state.status === "loading") {
      status.textContent = "Loading trending boards…";
    } else if (state.status === "error") {
      status.textContent = `Could not load the latest snapshot: ${state.error ?? "unknown error"}`;
    } else if (state.status === "empty") {
      status.textContent = "No items in this snapshot";
    } else if (state.favoritesOnly) {
      const total = favoritesStore.list().length;
      status.textContent = `Showing ${total} saved ${total === 1 ? "item" : "items"} on this browser`;
    } else {
      const total = currentBoards().reduce((sum, board) => sum + board.items.length, 0);
      status.textContent = `Showing ${Math.min(state.visibleCount, total)} of ${total} items`;
    }
  }

  function renderRetry() {
    const area = elements.retryArea;
    if (!area) return;
    area.replaceChildren();
    if (state.status !== "error") return;

    const message = documentImpl.createElement("p");
    message.className = "board-retry-message";
    message.textContent = state.error ?? "Snapshot request failed";

    const retry = documentImpl.createElement("button");
    retry.type = "button";
    retry.textContent = "Retry";
    retry.addEventListener("click", () => loadCategory());

    const raw = documentImpl.createElement("a");
    raw.className = "board-raw";
    raw.setAttribute("href", `${SNAPSHOT_BASE}/${encodeURIComponent(state.category)}?boards=50`);
    raw.textContent = "Read the raw category API";

    area.append(message, retry, raw);
  }

  function renderLoadMore() {
    const button = elements.loadMore;
    if (!button) return;
    const boards = currentBoards();
    const total = boards.reduce((sum, board) => sum + board.items.length, 0);
    const visible = visibleItems(
      boards.flatMap((board) => board.items),
      state.query,
      total,
    ).length;
    const atEnd = state.visibleCount >= visible;
    const hidden = state.favoritesOnly || state.status !== "ready" || atEnd;
    button.hidden = hidden;
    if (hidden) button.setAttribute("hidden", "");
    else button.removeAttribute("hidden");
    button.setAttribute("aria-hidden", String(hidden));
  }

  function renderFavoritesChip() {
    const button = elements.favoritesButton;
    if (!button) return;
    button.setAttribute("aria-pressed", String(state.favoritesOnly));
    button.textContent = "Favorites";
  }

  function renderClearSaved() {
    const parent = elements.categoryRow ?? elements.favoritesButton?.parentElement;
    if (elements.clearSaved) elements.clearSaved.remove();
    elements.clearSaved = null;
    if (!parent || !state.favoritesOnly) return;

    const clear = documentImpl.createElement("button");
    clear.type = "button";
    clear.className = "chip board-clear-saved";
    clear.textContent = "Clear saved";
    clear.addEventListener("click", () => {
      const confirmImpl = options.confirmImpl ?? globalThis.confirm;
      if (confirmImpl("Remove all saved items from this browser?")) {
        favoritesStore.clear(true);
        renderAll();
      }
    });
    parent.appendChild(clear);
    elements.clearSaved = clear;
  }

  function renderAll() {
    renderCategoryChips();
    renderPlatformChips();
    renderFavoritesChip();
    renderClearSaved();
    renderHeading();
    renderList();
    renderStatusLine();
    renderRetry();
    renderLoadMore();
  }

  async function loadCategory() {
    if (abortController) abortController.abort();
    abortController = new AbortController();
    state.status = "loading";
    state.error = null;
    renderAll();

    try {
      const payload = await fetchCategory(state.category, {
        fetchImpl,
        signal: abortController.signal,
      });
      const view = normalizeSnapshot(payload, manifest, state.category);
      state.boards = view.boards;
      state.boardHash = null;
      state.visibleCount = PAGE_SIZE;
      state.status = state.boards.length > 0 ? "ready" : "empty";
      state.error = null;
      syncUrl();
      renderAll();
    } catch (error) {
      if (isAbortError(error)) return;
      state.status = "error";
      state.error = error instanceof Error ? error.message : String(error);
      state.boards = [];
      state.boardHash = null;
      renderAll();
    }
  }

  function setCategory(category) {
    state.category = category;
    state.boardHash = null;
    state.visibleCount = PAGE_SIZE;
    return loadCategory();
  }

  function selectBoard(hashid) {
    state.boardHash = hashid;
    state.visibleCount = PAGE_SIZE;
    renderAll();
    syncUrl();
  }

  function setQuery(query) {
    state.query = query ?? "";
    state.visibleCount = PAGE_SIZE;
    renderAll();
  }

  function loadMore() {
    state.visibleCount += PAGE_SIZE;
    renderAll();
  }

  function toggleFavoritesOnly() {
    state.favoritesOnly = !state.favoritesOnly;
    renderAll();
  }

  function bindControls() {
    if (elements.search) {
      elements.search.addEventListener("input", (event) => setQuery(event.target?.value ?? ""));
    }
    if (elements.loadMore) {
      elements.loadMore.addEventListener("click", loadMore);
    }
    if (elements.favoritesButton) {
      elements.favoritesButton.addEventListener("click", toggleFavoritesOnly);
    }
  }

  bindControls();

  return {
    state,
    elements,
    loadCategory,
    setCategory,
    selectBoard,
    setQuery,
    loadMore,
    toggleFavoritesOnly,
    renderAll,
  };
}

async function boot() {
  let manifest = { categories: [], boards: [] };
  try {
    const response = await fetch("/boards-manifest.json");
    if (response.ok) manifest = await response.json();
  } catch {
    // Keep an empty manifest so the page can still surface the API failure.
  }
  const controller = createBoardsController(document, { manifest, location, history });
  controller.loadCategory();
}

if (typeof document !== "undefined") {
  boot().catch(() => {});
}
