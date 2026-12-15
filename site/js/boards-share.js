/**
 * Share-or-copy fallback chain for one board item.
 *
 * Order: native Web Share → `clipboard.writeText` → Range/Selection select →
 * visible manual link. A user-cancelled share (`AbortError`) never falls
 * through to the clipboard; any other share failure does. The entry validates
 * the URL with the same HTTPS/no-credential guard as the snapshot layer; an
 * invalid URL returns `invalid` without touching share, clipboard, selection,
 * or rendering a clickable href. Every branch announces through the caller-
 * supplied status element. No third-party share SDK, no toast animation.
 */

import { safeHttpsUrl } from "./boards-api.js";

export async function shareOrCopy(item, deps = {}) {
  const {
    navigatorImpl = globalThis.navigator,
    statusElement = null,
    fallbackRoot = null,
    documentImpl = globalThis.document,
    selection = globalThis.getSelection?.(),
  } = deps;

  const announce = (message) => {
    if (statusElement) statusElement.textContent = message;
  };

  const url = safeHttpsUrl(item?.url);
  const title = item?.title ?? "";

  if (!url) {
    announce("No valid link to share.");
    return "invalid";
  }

  if (navigatorImpl?.share) {
    try {
      await navigatorImpl.share({ title, url });
      announce("Shared.");
      return "shared";
    } catch (error) {
      if (error?.name === "AbortError") {
        announce("Share cancelled.");
        return "cancelled";
      }
      // Any other share failure falls through to the clipboard chain.
    }
  }

  try {
    if (!navigatorImpl?.clipboard?.writeText) throw new Error("Clipboard unavailable");
    await navigatorImpl.clipboard.writeText(url);
    announce("Link copied to clipboard.");
    return "copied";
  } catch {
    let code = null;
    if (fallbackRoot) {
      fallbackRoot.replaceChildren();
      code = documentImpl.createElement("code");
      code.textContent = url;
      const link = documentImpl.createElement("a");
      link.setAttribute("href", url);
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
      link.textContent = url;
      fallbackRoot.append(code, link);
    }

    const range = documentImpl?.createRange?.();
    const currentSelection = selection ?? globalThis.window?.getSelection?.();
    if (range && currentSelection) {
      if (code) range.selectNodeContents(code);
      currentSelection.removeAllRanges();
      currentSelection.addRange(range);
      announce("Automatic copy failed. The link is selected; press Ctrl+C or Command+C.");
      return "selected";
    }
    announce("Copy this manually: the original link is shown below.");
    return "manual";
  }
}
