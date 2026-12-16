/**
 * Page controller for the independent /boards route.
 *
 * Owns the category, selected board, search query, visible window and error
 * state. Category changes start a new snapshot request and abort the previous
 * one; platform selection reuses boards already loaded. Only category and
 * selected board are written to the URL — the search term stays session-local.
 */

import { PAGE_SIZE, SNAPSHOT_BASE, fetchCategory, filterItems, normalizeSnapshot } from "./boards-api.js?v=bd6f55fead08";
import { renderBoard, captureLabel, renderStatus } from "./boards-view.js?v=9e53644a584d";
import { createFavoritesStore, SESSION_ONLY_MESSAGE } from "./boards-storage.js?v=11c44cf49036";
import { shareOrCopy } from "./boards-share.js?v=676e3355c26c";

const DEFAULT_CATEGORY = "ent";

function readUrlParams(locationImpl) {
  const params = new URLSearchParams(locationImpl?.search ?? "");
  return {
    category: params.get("category"),
    boardHash: params.get("board"),
  };
}

export function createBoardsController(documentImpl, options = {}) {
  const manifest = options.manifest ?? [];
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const historyImpl = options.history
    ?? (typeof globalThis.history !== "undefined" ? globalThis.history : { replaceState() {} });
  const initial = options.params ?? readUrlParams(options.location);
  const categories = (manifest.categories ?? []).map(category => category.id);
  const linkedBoard = manifest.boards?.find(board => board.hashid === initial.boardHash);
  const category = [initial.category, ...(linkedBoard?.categories ?? []), DEFAULT_CATEGORY]
    .find(id => categories.includes(id)) ?? categories[0] ?? DEFAULT_CATEGORY;

  const state = {
    category,
    boardHash: initial.boardHash,
    query: "",
    visibleCount: PAGE_SIZE,
    favoritesOnly: false,
    boards: [],
    status: "loading",
    notice: "",
    error: null,
  };

  let abortController = null;

  const elements = {
    picker: documentImpl.getElementById("board-picker"),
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

  function syncUrl() {
    const params = new URLSearchParams();
    params.set("category", state.category);
    if (state.boardHash) params.set("board", state.boardHash);
    historyImpl.replaceState({ category: state.category, boardHash: state.boardHash }, "", `/boards?${params.toString()}`);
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

  function renderHeading(selected) {
    if (elements.heading) {
      elements.heading.textContent = state.favoritesOnly
        ? "Saved on this browser"
        : selected
          ? selected.label
          : "Boards";
    }
    if (elements.meta) {
      elements.meta.textContent = "";
      if (state.favoritesOnly) {
        elements.meta.textContent = "Saved locally on this browser; not synced across devices.";
      } else if (selected) {
        elements.meta.textContent = captureLabel(selected.capturedAt) + " · ";
        elements.meta.appendChild(renderStatus(documentImpl, selected.status));
      }
    }
  }

  function renderEmptyMessage(list, message) {
    const note = documentImpl.createElement("p");
    note.className = "board-empty";
    note.textContent = message;
    list.appendChild(note);
  }

  function renderList(selected, matches) {
    const list = elements.list;
    if (!list) return;
    list.replaceChildren();

    if (state.favoritesOnly) {
      renderFavorites(list);
      return;
    }

    if (state.status === "error") {
      renderEmptyMessage(list, "Could not load this category.");
      return;
    }

    if (state.status === "loading") return;

    if (!selected?.items.length) {
      renderEmptyMessage(list, "No items in this snapshot");
      return;
    }
    if (matches.length === 0) {
      renderEmptyMessage(list, "No results in this board");
      const reset = documentImpl.createElement("button");
      reset.type = "button";
      reset.textContent = "Clear search";
      reset.addEventListener("click", () => setQuery(""));
      list.appendChild(reset);
      return;
    }

    matches.slice(0, state.visibleCount).forEach((item, itemIndex) => {
      list.appendChild(renderBoard(documentImpl, selected, item, itemIndex, cardActions(item, selected)));
    });
  }

  function cardActions(item, board) {
    return {
      sharedHeader: !state.favoritesOnly && Boolean(elements.meta),
      isFavorite: (url) => favoritesStore.has(url, item.title),
      onToggle: (snapshot) => {
        favoritesStore.toggle(board ? { ...snapshot, boardLabel: board.label } : snapshot);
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
      const { boardLabel, rank } = record.snapshot ?? {};
      note.textContent = [
        boardLabel,
        rank && `#${rank} at capture`,
        "Saved on this browser",
        record.savedAt,
      ].filter(Boolean).join(" · ");
      card.appendChild(note);
      list.appendChild(card);
    });
  }

  function renderStatusLine(total) {
    const status = elements.status;
    if (!status) return;
    if (state.favoritesOnly) {
      const count = favoritesStore.list().length;
      status.textContent = `Showing ${count} saved ${count === 1 ? "item" : "items"} on this browser`;
    } else if (state.status === "loading") {
      status.textContent = "Loading trending boards…";
    } else if (state.status === "error") {
      status.textContent = `Could not load the latest snapshot: ${state.error ?? "unknown error"}`;
    } else if (state.status === "empty") {
      status.textContent = "No items in this snapshot";
    } else {
      status.textContent = `Showing ${Math.min(state.visibleCount, total)} of ${total} items`;
    }
    if (state.notice && !state.favoritesOnly) status.textContent = state.notice + " " + status.textContent;
    if (!favoritesStore.persistent) status.textContent += " " + SESSION_ONLY_MESSAGE;
  }

  function renderRetry() {
    const area = elements.retryArea;
    if (!area) return;
    area.replaceChildren();
    if (state.favoritesOnly || !["error", "empty"].includes(state.status)) return;

    const message = documentImpl.createElement("p");
    message.className = "board-retry-message";
    message.textContent = state.error ?? "No usable entries in this snapshot.";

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

  function renderLoadMore(total) {
    const button = elements.loadMore;
    if (!button) return;
    const atEnd = state.visibleCount >= total;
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
    const selected = state.boards.find(board => board.hashid === state.boardHash);
    const matches = filterItems(selected?.items ?? [], state.query);
    if (elements.search) {
      elements.search.disabled = state.status !== "ready" || state.favoritesOnly;
      elements.search.value = state.favoritesOnly ? "" : state.query;
    }
    if (elements.picker) {
      elements.picker.hidden = state.favoritesOnly || !pickerBoards.size;
      elements.picker.value = state.boardHash ? state.category + ":" + state.boardHash : "";
    }
    renderCategoryChips();
    renderPlatformChips();
    renderFavoritesChip();
    renderClearSaved();
    renderHeading(selected);
    renderList(selected, matches);
    renderStatusLine(matches.length);
    renderRetry();
    renderLoadMore(matches.length);
  }

  async function loadCategory() {
    if (abortController) abortController.abort();
    abortController = new AbortController();
    const { signal } = abortController;
    state.boards = [];
    state.status = "loading";
    state.notice = "";
    state.error = null;
    renderAll();

    try {
      const payload = await fetchCategory(state.category, { fetchImpl, signal });
      if (signal.aborted) return;
      const view = normalizeSnapshot(payload, manifest, state.category);
      state.boards = view.boards;
      for (const board of state.boards) {
        for (const item of board.items) item.platform ??= board.label;
      }
      chooseBoard(state.boardHash);
      state.error = null;
      syncUrl();
      renderAll();
    } catch (error) {
      if (signal.aborted) return;
      state.status = "error";
      state.error = error instanceof Error ? error.message : String(error);
      state.boards = [];
      renderAll();
    }
  }

  function setCategory(category, boardHash = null) {
    state.category = category;
    state.boardHash = boardHash;
    state.query = "";
    state.favoritesOnly = false;
    state.visibleCount = PAGE_SIZE;
    syncUrl();
    return loadCategory();
  }

  function chooseBoard(hashid) {
    const requested = state.boards.find(board => board.hashid === hashid);
    const selected = requested ?? state.boards.find(board => board.items.length) ?? state.boards[0];
    state.notice = hashid && !requested ? "The requested board is unavailable." : "";
    state.boardHash = selected?.hashid ?? null;
    state.status = selected?.items.length ? "ready" : "empty";
    state.visibleCount = PAGE_SIZE;
  }

  function selectBoard(hashid) {
    chooseBoard(hashid);
    state.query = "";
    state.favoritesOnly = false;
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

  const pickerBoards = new Map();
  function bindPicker(picker) {
    const placeholder = documentImpl.createElement("option");
    placeholder.value = "";
    placeholder.disabled = true;
    placeholder.textContent = "Choose a board";
    picker.appendChild(placeholder);
    for (const category of manifest.categories ?? []) {
      const group = documentImpl.createElement("optgroup");
      group.label = category.label;
      for (const board of manifest.boards ?? []) {
        if (!board.categories.includes(category.id)) continue;
        const option = documentImpl.createElement("option");
        option.value = category.id + ":" + board.hashid;
        option.textContent = board.label;
        pickerBoards.set(option.value, { category: category.id, hashid: board.hashid });
        group.appendChild(option);
      }
      if (group.children.length) picker.appendChild(group);
    }
    picker.addEventListener("change", () => {
      const requested = pickerBoards.get(picker.value);
      if (!requested) return;
      if (requested.category === state.category && state.boards.length) selectBoard(requested.hashid);
      else setCategory(requested.category, requested.hashid);
    });
  }

  function bindControls() {
    if (elements.picker) bindPicker(elements.picker);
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
