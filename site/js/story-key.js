// Stable across translation edits. Rank alone is not unique in historical editions.
export function storyKey(item) {
  const identity = JSON.stringify([item.rank, item.original, item.url]);
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(identity)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return hash.toString(36);
}
