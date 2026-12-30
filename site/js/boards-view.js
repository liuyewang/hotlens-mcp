/**
 * Safe DOM rendering for the independent /boards page.
 *
 * All dynamic content goes through `createElement` and `textContent`; snapshot
 * strings are never injected as parsed markup. Cards render only
 * fields that the normalization layer kept: missing description, duration,
 * interactions, thumbnail, or rank are omitted rather than filled with
 * placeholders.
 */

import { PAGE_SIZE, filterItems, isSourceHomepage } from "./boards-api.js?v=e724a0cf82b6";

const localTime = new Intl.DateTimeFormat("en-US", {
  year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  hourCycle: "h23", timeZone: "Asia/Shanghai",
});

export function captureLabel(timestamp) {
  if (!Number.isFinite(Date.parse(timestamp))) return "Capture time unavailable";
  return `Captured ${localTime.format(new Date(timestamp))} Beijing time`;
}

const STATUS_LABELS = {
  fresh: "Fresh capture",
  stale: "Stale",
  degraded: "Degraded",
};

/**
 * Window the already-fetched, already-filtered items. The count is floored at
 * PAGE_SIZE so a caller can never ask for a sub-page window smaller than the
 * first screen.
 */
export function visibleItems(items, query, count) {
  return filterItems(items, query).slice(0, Math.max(PAGE_SIZE, count));
}

function setText(documentImpl, tag, className, value) {
  const element = documentImpl.createElement(tag);
  element.className = className;
  element.textContent = value;
  return element;
}

/** Map a normalized freshness status to one of the four neutral public labels. */
export function renderStatus(documentImpl, status) {
  const span = documentImpl.createElement("span");
  span.className = "board-freshness";
  span.textContent = STATUS_LABELS[status] ?? "Freshness unknown";
  return span;
}

function formatDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

// Preserve the source's precision and label. A bare number has no known metric.
function sourceMagnitude(value) {
  const match = /^(\d+)(?:\.(\d+))?\s*([万亿])(热度)?$/.exec(value);
  if (!match) return;
  const [, whole, fraction = "", unit, heat] = match;
  const places = unit === "万" ? 4 : 8;
  if (fraction.length > places || whole.length > 12) return;
  const expanded = BigInt(whole + fraction.padEnd(places, "0")).toLocaleString("en-US");
  return `${heat ? "Heat" : "Source value"} ${value} (${expanded})`;
}

function realInteractions(item) {
  if (!item.interactions || typeof item.interactions !== "object") return [];
  return Object.entries(item.interactions).filter(
    ([, value]) => typeof value === "string" && value.trim(),
  );
}

/**
 * Render one item card for a board.
 *
 * @param {Document} documentImpl
 * @param {object} board - normalized board (`ranked`, `status`, `capturedAt`, …)
 * @param {object} item - normalized item
 * @param {number} [index] - position within the board, for unique expand ids
 * @param {object} [actions] - optional card actions: `isFavorite(url)`,
 *   `onToggle(item)`, `onShare(item)`. Omitted leaves the card action-free.
 */
export function renderBoard(documentImpl, board, item, index = 0, actions) {
  const card = documentImpl.createElement("article");
  const hasImage = Boolean(item.thumbnail);
  card.className = `board-card ${hasImage ? "media" : "text"}`;

  if (hasImage) {
    const img = documentImpl.createElement("img");
    img.className = "board-media";
    img.setAttribute("loading", "lazy");
    img.setAttribute("referrerpolicy", "no-referrer");
    img.setAttribute("alt", "");
    img.setAttribute("src", item.thumbnail);
    img.addEventListener("error", () => img.remove());
    card.appendChild(img);
  }

  const body = documentImpl.createElement("div");
  body.className = "board-body";

  const head = documentImpl.createElement("div");
  head.className = "board-head";

  if (board.ranked && item.rank != null) {
    head.appendChild(setText(documentImpl, "span", "board-rank", `#${item.rank}`));
  }

  const link = documentImpl.createElement("a");
  link.className = "board-title";
  link.setAttribute("href", item.url);
  link.setAttribute("target", "_blank");
  link.setAttribute("rel", "noopener noreferrer");
  link.textContent = item.title;
  head.appendChild(link);
  body.appendChild(head);

  const meta = documentImpl.createElement("div");
  meta.className = "board-meta";

  const interactions = realInteractions(item);
  const extra = interactions.some(([, value]) => value.trim() === item.extra) ? undefined : item.extra;
  const magnitude = extra && sourceMagnitude(extra);
  const metaParts = [];
  if (board.ranked && item.alsoRanked?.length) {
    metaParts.push(`Also ranked ${item.alsoRanked.map(rank => `#${rank}`).join(", ")}`);
  }
  if (magnitude) metaParts.push(magnitude);
  else if (extra && !item.description) metaParts.push(extra);
  if (isSourceHomepage(item.url)) metaParts.push("Source homepage");
  const shared = actions?.sharedHeader;
  if (item.platform && (!shared || item.platform !== board.label)) metaParts.push(item.platform);
  if (item.publishedAt) metaParts.push(`Published ${item.publishedAt}`);
  const capturedAt = item.capturedAt ?? board.capturedAt;
  if (capturedAt && (!shared || capturedAt !== board.capturedAt)) metaParts.push(captureLabel(capturedAt));
  metaParts.forEach((part) => meta.appendChild(setText(documentImpl, "span", "board-meta-part", part)));
  if (!shared || board.status !== "fresh") meta.appendChild(renderStatus(documentImpl, board.status));
  if (meta.children.length) body.appendChild(meta);

  if (interactions.length > 0) {
    const list = documentImpl.createElement("ul");
    list.className = "board-interactions";
    for (const [label, value] of interactions) {
      const row = documentImpl.createElement("li");
      row.textContent = `${label}: ${value}`;
      list.appendChild(row);
    }
    body.appendChild(list);
  }

  if (Number.isFinite(item.durationSec) && item.durationSec > 0) {
    body.appendChild(
      setText(documentImpl, "span", "board-duration", formatDuration(item.durationSec)),
    );
  }

  const actionButtons = [];

  if (item.description) {
    const panelId = `desc-${board.hashid}-${index}`;
    const panel = documentImpl.createElement("div");
    panel.className = "board-desc";
    panel.id = panelId;
    panel.hidden = true;
    panel.textContent = item.description;
    if (extra && !magnitude) {
      panel.appendChild(setText(documentImpl, "p", "board-extra", extra));
    }

    const expand = documentImpl.createElement("button");
    expand.type = "button";
    expand.className = "board-expand";
    expand.setAttribute("aria-expanded", "false");
    expand.setAttribute("aria-controls", panelId);
    expand.textContent = "Expand";
    expand.addEventListener("click", () => {
      panel.hidden = !panel.hidden;
      expand.setAttribute("aria-expanded", String(!panel.hidden));
      expand.textContent = panel.hidden ? "Expand" : "Collapse";
    });

    actionButtons.push(expand);
    body.appendChild(panel);
  }

  if (actions?.onShare) {
    const share = documentImpl.createElement("button");
    share.type = "button";
    share.className = "board-share";
    share.textContent = "Share / Copy";
    share.addEventListener("click", () => actions.onShare(item));
    actionButtons.push(share);
  }

  if (actions?.onToggle) {
    const save = documentImpl.createElement("button");
    save.type = "button";
    save.className = "board-save";
    const pressed = actions.isFavorite?.(item.url) ?? false;
    save.setAttribute("aria-pressed", String(pressed));
    save.textContent = pressed ? "Saved" : "Save";
    save.addEventListener("click", () => actions.onToggle(item));
    actionButtons.push(save);
  }

  if (actionButtons.length > 0) {
    const actionsRow = documentImpl.createElement("div");
    actionsRow.className = "board-actions";
    for (const button of actionButtons) actionsRow.appendChild(button);
    body.appendChild(actionsRow);
  }

  card.appendChild(body);
  return card;
}
