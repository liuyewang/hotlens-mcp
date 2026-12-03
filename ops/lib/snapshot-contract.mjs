// Pure collection-contract helpers shared by scheduled collectors.
// No network or filesystem work lives here so failure semantics can be tested.

import { createHash } from "node:crypto";

export function hashItems(items) {
  return createHash("sha256").update(JSON.stringify(items)).digest("hex");
}

export function reconcileBoard({ candidate, previous, attemptedAt }) {
  const failed = Boolean(candidate?.error) || !Array.isArray(candidate?.items) || candidate.items.length === 0;
  const message = candidate?.error || "collector returned no usable items";

  if (!failed) {
    const fetchedAt = candidate.source_fetched_at || attemptedAt;
    const { error: _error, last_error: _lastError, ...clean } = candidate;
    return {
      ...clean,
      source_fetched_at: fetchedAt,
      last_success_at: fetchedAt,
      last_attempt_at: attemptedAt,
      content_hash: hashItems(candidate.items),
      degraded: false,
      stale: false,
    };
  }

  if (previous && Array.isArray(previous.items) && previous.items.length > 0) {
    return {
      ...previous,
      last_attempt_at: attemptedAt,
      degraded: true,
      stale: true,
      last_error: message,
    };
  }

  return {
    ...candidate,
    items: [],
    source_fetched_at: null,
    last_attempt_at: attemptedAt,
    degraded: true,
    stale: true,
    error: message,
    last_error: message,
  };
}

export function buildSourceShard({ category, shard, runId, attemptedAt, publishedAt, candidates, previous }) {
  const previousById = new Map((previous?.boards || []).map((board) => [board.hashid, board]));
  const boards = candidates.map((candidate) => reconcileBoard({
    candidate,
    previous: previousById.get(candidate.hashid),
    attemptedAt,
  }));
  const succeeded = candidates.filter((board) => !board.error && Array.isArray(board.items) && board.items.length > 0).length;
  const served = boards.filter((board) => Array.isArray(board.items) && board.items.length > 0).length;
  const degraded = boards.filter((board) => board.degraded).length;

  return {
    schema_version: "2.0",
    category,
    shard,
    run_id: runId,
    attempted_at: attemptedAt,
    generated_at: publishedAt,
    counts: { attempted: candidates.length, succeeded, served, degraded },
    boards,
  };
}

export function canPublishShard(shard, minimumSuccessRate = 0.7) {
  const { attempted, succeeded } = shard.counts;
  return attempted > 0 && succeeded / attempted >= minimumSuccessRate;
}
