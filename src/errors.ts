/**
 * Every error surfaced to an agent must carry a human-readable message.
 * Raw Node errors (ECONNREFUSED, stack traces) are never returned directly.
 */
export class HotLensError extends Error {
  readonly code: string;
  readonly userMessage: string;

  constructor(code: string, userMessage: string, options?: { cause?: unknown }) {
    super(userMessage);
    this.name = "HotLensError";
    this.code = code;
    this.userMessage = userMessage;
    if (options?.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

export class AllSourcesFailedError extends HotLensError {
  constructor(details: string[]) {
    super(
      "ALL_SOURCES_FAILED",
      `All sources failed. Details: ${details.join("; ")}`,
    );
    this.name = "AllSourcesFailedError";
  }
}

export function toUserMessage(platformLabel: string, err: unknown): string {
  if (err instanceof HotLensError) return err.userMessage;

  const status = (err as { status?: number } | undefined)?.status;
  if (status === 403) {
    return `${platformLabel} blocked this request (403). It may require a cookie or a different network.`;
  }
  if (status === 401) {
    return `${platformLabel} requires authentication (401). This source needs a cookie to work.`;
  }
  if (status === 404) {
    return `${platformLabel} endpoint returned 404. The API path may have changed.`;
  }

  const name = (err as { name?: string } | undefined)?.name;
  if (name === "AbortError") {
    return `${platformLabel} did not respond in time and was skipped.`;
  }

  const message = err instanceof Error ? err.message : String(err);
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET/i.test(message)) {
    return `${platformLabel} is unreachable from this network.`;
  }
  if (/Unexpected token|JSON/i.test(message)) {
    return `${platformLabel} returned data we could not parse. The layout may have changed.`;
  }
  return `${platformLabel} failed unexpectedly: ${message.slice(0, 160)}`;
}
