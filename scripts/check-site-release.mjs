import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const origin = "https://hotlens.ai";
export const fingerprint = bytes => createHash("sha256").update(bytes).digest("hex").slice(0, 12);

export function assetPattern(path) {
  return path.endsWith(".html")
    ? /<(?:link\b[^>]*?\bhref|script\b[^>]*?\bsrc)=["']([^"']+\.(?:css|js)(?:\?[^"']*)?)["']/gi
    : /^\s*import\s+(?:[^;"']*?\bfrom\s*)?["']([^"']+)["']/gm;
}

// Follow the site's local stylesheets, module scripts and static JS imports.
// Read paths from this checkout so an old HTML response cannot select old assets.
export function releaseFiles() {
  const files = new Map();
  function add(url, path = url.pathname) {
    if (url.origin !== origin || url.username || url.password) throw Error("Expected a local asset");
    if (files.has(url.href)) return;
    const bytes = readFileSync(new URL("../site" + path, import.meta.url));
    files.set(url.href, bytes);
    if (!/\.(html|js)$/.test(path)) return;
    for (const [, target] of bytes.toString().matchAll(assetPattern(path))) add(new URL(target, url));
  }
  // Derive clean URLs from the local Pages output. An accidentally omitted
  // sitemap entry must not cause a public page to escape release verification.
  for (const name of readdirSync(new URL("../site/", import.meta.url))) {
    if (name === "404.html" || !/\.(html|csv|ris)$/.test(name)) continue;
    const slug = name === "index.html" ? "" : name.replace(/\.html$/, "");
    add(new URL("/" + slug, origin), "/" + name);
  }
  for (const name of ["llms.txt", "openapi.json", "robots.txt", "sitemap.xml", "sitemap.css", "boards-manifest.json"]) {
    add(new URL("/" + name, origin));
  }
  for (const path of ["/favicon.svg?v=2", "/apple-touch-icon.png?v=2", "/og.png?v=2"]) {
    add(new URL(path, origin));
  }
  return files;
}

export async function verifyRelease(files, get = fetch, log = console.log, waits = [5000, 15000, 45000]) {
  let pending = [...files.keys()];
  for (const [attempt, wait] of [0, ...waits].entries()) {
    if (wait) await delay(wait);
    const failed = [];
    for (const url of pending) {
      const expected = files.get(url);
      const prefix = `attempt=${attempt + 1} ${url}`;
      try {
        const res = await get(url, {
          redirect: "error", signal: AbortSignal.timeout(12000),
          headers: { "User-Agent": "HotLens-Public-Check/1.0" },
        });
        const bytes = Buffer.from(await res.arrayBuffer());
        const ok = res.status === 200 && expected.equals(bytes);
        const state = ok ? "ok" : `mismatch expected=${fingerprint(expected)}`;
        log(`${prefix} ${state} HTTP=${res.status} sha=${fingerprint(bytes)} cache=${res.headers.get("cf-cache-status")} ttl=${res.headers.get("cache-control")}`);
        if (ok) continue;
      } catch (err) {
        log(`${prefix} request failed: ${err.cause?.code ?? err.name}`);
      }
      failed.push(url);
    }
    pending = failed;
    if (!pending.length) break;
  }
  return pending;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = releaseFiles();
  const failed = await verifyRelease(files);
  console.log(`${files.size - failed.length}/${files.size} matched`);
  if (failed.length) process.exitCode = 1;
}
