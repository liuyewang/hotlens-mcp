import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { assetPattern, fingerprint } from "./check-site-release.mjs";

// Process imports before hashing the importing script. Only write after the
// entire graph has resolved, so a missing import cannot leave a partial update.
export function assetUpdates(root = new URL("../site/", import.meta.url)) {
  const hashes = new Map();
  const pending = new Set();
  const changed = new Map();
  function visit(path) {
    if (hashes.has(path)) return hashes.get(path);
    if (pending.has(path)) throw Error("Circular site import: " + path);
    pending.add(path);
    const file = new URL("." + path, root);
    const source = readFileSync(file, "utf8");
    const updated = path.endsWith(".css") ? source : source.replace(assetPattern(path), (match, ref) => {
      const url = new URL(ref, "https://hotlens.ai" + path);
      if (url.origin !== "https://hotlens.ai" || url.hash || !/^(?:\?v=[\w.-]+)?$/.test(url.search)) {
        throw Error("Unexpected site reference: " + ref);
      }
      const next = ref.split("?")[0] + "?v=" + visit(url.pathname);
      return match.replace(ref, next);
    });
    if (updated !== source) changed.set(file, updated);
    pending.delete(path);
    const hash = fingerprint(updated);
    hashes.set(path, hash);
    return hash;
  }
  for (const name of readdirSync(root)) if (name.endsWith(".html")) visit("/" + name);
  return changed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [file, text] of assetUpdates()) {
    writeFileSync(file, text);
    console.log("Updated", file.pathname);
  }
}
