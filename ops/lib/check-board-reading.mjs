import assert from "node:assert/strict";

// Compare the published package with the input edition, independent of its local index.
export function checkBoardReading(day, platform, items) {
  assert.ok(Array.isArray(items) && items.length, platform + ": empty ranking");
  const candidates = day.boards.filter(b => b.platform === platform).flatMap(b => b.items);
  const stats = { rows: items.length, translated: 0, corrected: 0 };
  for (const item of items) {
    const label = platform + " #" + item.rank;
    assert.ok(Number.isFinite(Date.parse(item.source_fetched_at)), label + ": unknown capture");
    const matches = candidates.filter(row =>
      row.rank === item.rank && row.title === item.title && row.url === item.url &&
      row.source_fetched_at === item.source_fetched_at &&
      Date.parse(row.source_fetched_at) <= Date.parse(day.generated_at));
    const expected = matches.length === 1 ? matches[0] : undefined;
    for (const key of ["title_en", "gloss", "correction"]) {
      assert.deepEqual(item[key], expected?.[key], label + ": unexpected " + key);
    }
    if (expected) stats.translated++;
    if (expected?.correction) stats.corrected++;
  }
  return stats;
}
