/**
 * Live English brief for the static Pages site.
 *
 * Read-only GET to https://api.hotlens.ai/brief. No Worker, R2, model, or
 * analytics dependency. If the real response fails, the UI shows the concrete
 * error, a Retry button, and a raw API link — it never substitutes illustrative
 * data. Pure normalization lives in `normalizeBrief`; DOM building uses
 * `createElement`/`textContent` only, so API strings are never injected through
 * `innerHTML`.
 */

export const BRIEF_URL = "https://api.hotlens.ai/brief";
export const STALE_AFTER_MS = 36 * 60 * 60 * 1000;

/**
 * Source links must be plain http/https URLs. `javascript:`, `data:`,
 * `mailto:`, relative paths and unparseable strings are dropped like a missing
 * field so a crafted upstream entry cannot inject a non-web scheme into a
 * rendered anchor.
 */
function isHttpUrl(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Accept either the wrapped fixture envelope `{ ok, data }` or the flat live
 * response `{ generated_at, boards, ... }` served by GET /brief.
 */
function resolveEnvelope(payload) {
  if (payload == null || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Malformed brief: payload is not an object");
  }
  if (payload.ok === false) {
    throw new Error("Malformed brief: ok is false");
  }
  const inner = payload.data;
  if (inner != null && typeof inner === "object" && !Array.isArray(inner)) {
    return inner;
  }
  return payload;
}

/**
 * @param {unknown} payload - raw brief response
 * @param {number} [now] - epoch ms; defaults to Date.now()
 * @returns {{generatedAt:string, stale:boolean, boards:Array<{platform:string,label:string,items:Array<{rank:number,title:string,gloss:string,url:string}>}>}}
 */
export function normalizeBrief(payload, now = Date.now()) {
  const data = resolveEnvelope(payload);
  if (!Array.isArray(data?.boards)) {
    throw new Error("Malformed brief: boards is not an array");
  }
  const timestamp = Date.parse(data.generated_at);
  if (!Number.isFinite(timestamp)) {
    throw new Error("Malformed brief: invalid generated_at");
  }

  const boards = data.boards
    .map((board) => ({
      platform: String(board?.platform ?? ""),
      label: String(board?.platform_en ?? board?.platform ?? "Unknown board"),
      items: (Array.isArray(board?.items) ? board.items : [])
        .filter(
          (entry) =>
            typeof entry?.title_en === "string" &&
            entry.title_en.trim() &&
            isHttpUrl(entry?.url),
        )
        .slice(0, 5)
        .map((entry) => ({
          rank: entry.rank,
          title: entry.title_en.trim(),
          gloss: typeof entry.gloss === "string" ? entry.gloss : "",
          url: entry.url.trim(),
        })),
    }))
    .filter((board) => board.platform && board.items.length > 0);

  return {
    generatedAt: data.generated_at,
    stale: now - timestamp > STALE_AFTER_MS,
    boards,
  };
}

/**
 * Fetch and normalize the live brief with a hard timeout.
 *
 * @param {{fetchImpl?: typeof fetch, timeoutMs?: number, now?: number}} [options]
 */
export async function fetchBrief({ fetchImpl = globalThis.fetch, timeoutMs = 8000, now = Date.now() } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(BRIEF_URL, {
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Brief request failed: HTTP ${response.status}`);
    }
    return normalizeBrief(await response.json(), now);
  } finally {
    clearTimeout(timer);
  }
}

// Preserve platform order and avoid claiming a cross-platform popularity rank.
function readingViews(boards) {
  const views = boards.map(board => ({
    label: board.label,
    items: board.items.map(item => ({ ...item, source: board.label })),
  }));
  if (views.length < 2) return views;

  const quick = [];
  for (const board of views) {
    const pick = board.items.find(item => item.gloss.trim() &&
      !quick.some(earlier => earlier.url === item.url || earlier.title === item.title));
    if (pick) quick.push(pick);
    if (quick.length === 3) break;
  }
  if (quick.length >= 2) views.unshift({ label: "Quick read", items: quick, quick: true });
  return views;
}

function sourceLabel(item) {
  const rank = Number.isInteger(item.rank) && item.rank > 0 ? `#${item.rank} · ` : "";
  return `${item.source} · ${rank}${new URL(item.url).hostname}`;
}

/**
 * Mount the live brief component. `load` is bound to the Retry button so a
 * failed or empty state can be re-requested without a page reload.
 *
 * @param {HTMLElement} root
 * @param {{fetchImpl?: typeof fetch, timeoutMs?: number, now?: number, clipboard?: Clipboard}} [options]
 */
export async function initLiveBrief(root, options = {}) {
  const status = document.querySelector("#brief-status");
  let activeBoard = 0;

  const load = async () => {
    status.textContent = "Loading the latest English brief…";
    root.replaceChildren();
    try {
      const view = await fetchBrief(options);
      const generated = new Date(view.generatedAt);
      const timestamp = generated.toLocaleString("en-US", {
        timeZone: "Asia/Shanghai", month: "short", day: "numeric", year: "numeric",
        hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      });
      status.textContent = `${view.stale ? "This brief may be stale" : "Latest brief"} · ${timestamp} Beijing time`;
      status.setAttribute("data-stale", String(view.stale));
      root.replaceChildren();

      const meta = document.createElement("p");
      meta.className = "brief-meta";
      meta.textContent = "AI-generated English context. Open a headline to check the original source.";
      meta.title = `Generated ${generated.toISOString()}`;
      root.append(meta);

      if (view.boards.length === 0) {
        const empty = document.createElement("p");
        empty.className = "brief-empty";
        empty.textContent = "No English brief items are available in this capture.";
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = "Retry";
        retry.addEventListener("click", load);
        root.append(empty, retry);
        return;
      }

      const views = readingViews(view.boards);
      const tabs = document.createElement("div");
      tabs.className = "brief-platforms";
      const list = document.createElement("ol");
      list.className = "brief-list";

      const copy = document.createElement("button");
      copy.type = "button";
      const feedback = document.createElement("span");
      feedback.setAttribute("role", "status");
      const manual = document.createElement("textarea");
      manual.setAttribute("aria-label", "Stories and source links to copy");
      manual.readOnly = true;
      manual.rows = 8;
      copy.addEventListener("click", async () => {
        const current = views[activeBoard];
        const text = [
          `HotLens · Generated ${generated.toISOString()}`,
          `AI-generated English context. Verify the sources.${view.stale ? " This brief may be stale." : ""}`,
          ...current.items.map(item => [item.title, item.gloss.trim(), sourceLabel(item), item.url].filter(Boolean).join("\n")),
        ].join("\n\n");
        try {
          await (options.clipboard ?? navigator.clipboard).writeText(text);
          if (current !== views[activeBoard]) return;
          feedback.textContent = "Copied with sources.";
          manual.hidden = true;
        } catch {
          if (current !== views[activeBoard]) return;
          feedback.textContent = "Clipboard unavailable. Copy the text below.";
          manual.value = text;
          manual.hidden = false;
          manual.select();
        }
      });

      const renderBoard = () => {
        for (const [index, button] of [...tabs.children].entries()) {
          button.setAttribute("aria-pressed", String(index === activeBoard));
        }
        const { items, quick } = views[activeBoard];
        feedback.textContent = "";
        manual.hidden = true;
        copy.textContent = items.length === 1 ? "Copy story with link" : `Copy ${items.length} stories with links`;
        list.setAttribute("data-quick", String(!!quick));
        list.replaceChildren();
        for (const entry of items) {
          const row = document.createElement("li");
          const link = document.createElement("a");
          link.href = entry.url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = entry.title;
          const gloss = document.createElement("p");
          gloss.className = "brief-gloss";
          gloss.textContent = entry.gloss;
          const source = document.createElement("p");
          source.className = "brief-source";
          source.textContent = sourceLabel(entry);
          row.append(link);
          if (entry.gloss.trim()) row.append(gloss);
          row.append(source);
          list.append(row);
        }
      };

      views.forEach((board, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = board.label;
        button.setAttribute("aria-pressed", String(index === activeBoard));
        button.addEventListener("click", () => {
          activeBoard = index;
          renderBoard();
        });
        tabs.append(button);
      });

      const raw = document.createElement("a");
      raw.className = "brief-raw";
      raw.href = BRIEF_URL;
      raw.textContent = "Read the complete brief JSON";
      const actions = document.createElement("div");
      actions.className = "brief-actions";
      actions.append(copy, feedback, raw);
      root.append(tabs, list, actions, manual);
      renderBoard();
    } catch (error) {
      status.textContent = `Could not load the live brief: ${error instanceof Error ? error.message : String(error)}`;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "Retry";
      retry.addEventListener("click", load);
      const raw = document.createElement("a");
      raw.className = "brief-raw";
      raw.href = BRIEF_URL;
      raw.textContent = "Read the raw API instead";
      root.replaceChildren(retry, raw);
    }
  };

  await load();
}

if (typeof document !== "undefined") {
  const root = document.querySelector("#brief-app");
  if (root) initLiveBrief(root);
}
