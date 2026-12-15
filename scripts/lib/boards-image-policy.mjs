/**
 * Approved remote image host policy for the independent /boards page.
 *
 * Pure logic only: snapshot enumeration, gate report parsing, CSP allowlist
 * comparison. Network fetch (live snapshot + image/* verification) and file
 * IO live in the CLI wrapper `scripts/check-boards-image-policy.mjs`, so this
 * module can be exercised entirely with local fixtures.
 *
 * The approval rule:
 * - gate disabled (IMAGE_ENABLED=false): no remote image host may appear in
 *   img-src; measured thumbnails are ignored rather than allowlisted.
 * - gate enabled: approved set = verified measured hosts ∪ IMAGE_HOSTS.
 */

const SELF_TOKEN = "'self'";
const DATA_TOKEN = "data:";

/**
 * Parse IMAGE_ENABLED / IMAGE_HOSTS from the data-gate report text.
 * A malformed host list falls back to an empty array rather than throwing.
 */
export function parseGateReport(reportText) {
  const enabled = reportText.match(/^IMAGE_ENABLED=(true|false)$/m)?.[1] === "true";
  const rawHosts = reportText.match(/^IMAGE_HOSTS=(\[.*\])$/m)?.[1] ?? "[]";
  let gateHosts = [];
  try {
    const parsed = JSON.parse(rawHosts);
    if (Array.isArray(parsed)) gateHosts = parsed.filter((h) => typeof h === "string");
  } catch {
    gateHosts = [];
  }
  return { enabled, gateHosts };
}

/**
 * Collect unique https thumbnail hosts from snapshot boards. Non-HTTPS,
 * malformed, blank or null thumbnails are dropped; arrays are guarded.
 */
export function measuredHostsFromSnapshot(boards) {
  const hosts = new Set();
  for (const board of Array.isArray(boards) ? boards : []) {
    for (const item of Array.isArray(board?.items) ? board.items : []) {
      const thumbnail = typeof item?.thumbnail === "string" ? item.thumbnail.trim() : "";
      if (!thumbnail) continue;
      try {
        const url = new URL(thumbnail);
        if (url.protocol === "https:" && url.hostname) hosts.add(url.hostname);
      } catch {
        // Malformed URL: treat like a missing thumbnail.
      }
    }
  }
  return [...hosts].sort();
}

/** Extract remote hosts declared in the img-src directive of one CSP line. */
export function imgSrcDeclaredHosts(cspLine) {
  const match = cspLine.match(/img-src ([^;]+)/);
  if (!match) return [];
  return match[1]
    .split(/\s+/)
    .filter((token) => token && token !== SELF_TOKEN && token !== DATA_TOKEN);
}

/**
 * Expected approved remote hosts for the current gate decision.
 * Gate disabled → empty regardless of what the snapshot carries.
 */
export function expectedRemoteHosts({ enabled, measuredHosts, gateHosts }) {
  if (!enabled) return [];
  return [...new Set([...measuredHosts, ...gateHosts])].sort();
}

/**
 * Compare the committed CSP img-src against the approved set.
 * Returns { ok, errors, committed, expected }.
 * Errors cover: wildcard/builtin fallback, unapproved committed host,
 * approved host missing from the committed allowlist.
 */
export function reviewPolicy({ cspLine, enabled, measuredHosts, gateHosts }) {
  const committed = imgSrcDeclaredHosts(cspLine);
  const expected = expectedRemoteHosts({ enabled, measuredHosts, gateHosts });
  const errors = [];

  for (const token of committed) {
    if (token === "*" || token === "https:" || token.includes("*")) {
      errors.push(`wildcard/builtin fallback in img-src: ${token}`);
    }
  }

  const committedSet = new Set(committed);
  const expectedSet = new Set(expected);
  for (const host of committed) {
    if (!expectedSet.has(host)) errors.push(`unapproved remote image host in CSP: ${host}`);
  }
  for (const host of expected) {
    if (!committedSet.has(host)) errors.push(`approved image host missing from CSP: ${host}`);
  }

  return { ok: errors.length === 0, errors, committed, expected };
}
