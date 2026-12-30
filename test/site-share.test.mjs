import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sitemap = readFileSync("site/sitemap.xml", "utf8");
for (const [, url] of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) {
  const slug = new URL(url).pathname.slice(1) || "index";
  test(`English social preview for ${slug}`, () => {
    const head = readFileSync(`site/${slug}.html`, "utf8").split("</head>")[0];
    assert.match(head, /<html lang="en">/);
    assert.ok(head.includes(`<link rel="canonical" href="${url}">`));
    function meta(key) {
      const attr = key.startsWith("og:") ? "property" : "name";
      const matches = [...head.matchAll(new RegExp(`<meta ${attr}="${key}" content="([^"]+)">`, "g"))];
      assert.equal(matches.length, 1, key);
      return matches[0][1];
    }
    assert.equal(meta("og:url"), url);
    assert.equal(meta("og:locale"), "en_US");
    assert.equal(meta("og:site_name"), "HotLens");
    assert.ok(["article", "website"].includes(meta("og:type")));
    assert.equal(meta("twitter:card"), "summary_large_image");
    const alt = meta("og:image:alt");
    for (const prefix of ["og", "twitter"]) {
      assert.equal(meta(prefix + ":title"), head.match(/<title>(.+)<\/title>/)[1]);
      assert.equal(meta(prefix + ":description"), meta("description"));
      assert.equal(meta(prefix + ":image"), `https://hotlens.ai/share/${slug}.png`);
      assert.equal(meta(prefix + ":image:alt"), alt);
    }
    if (slug === "weibo-hot-search-api") {
      assert.match(alt, /Dec 9 and 10, 2026/);
      assert.match(alt, /22:00 Shanghai/);
      assert.match(alt, /#1 and #10/);
    }
    const png = readFileSync(`site/share/${slug}.png`);
    assert.equal(meta("og:image:type"), "image/png");
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    for (const [axis, offset, size] of [["width", 16, 1200], ["height", 20, 630]]) {
      assert.equal(meta("og:image:" + axis), String(size));
      assert.equal(png.readUInt32BE(offset), size);
    }
  });
}
