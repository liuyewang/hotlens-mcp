import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const home = readFileSync(new URL("../site/index.html", import.meta.url), "utf8");

test("the homepage advertises the brief feed and describes snapshots accurately", () => {
  const feed = home.match(/<link rel="alternate" type="application\/json"[^>]*>/)?.[0];
  assert.ok(feed?.includes('href="https://api.hotlens.ai/brief"'));
  const meta = JSON.parse(home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(meta.url, "https://hotlens.ai/");
  assert.match(meta.featureList.join(" "), /snapshots/i);
  assert.doesNotMatch(home, /right now|in real time/i);
});

test("readers can pick a dated edition on the first screen without installing a client", () => {
  assert.ok(home.indexOf('id="brief"') < home.indexOf('id="install"'));
  assert.match(home, /<input[^>]*type="date"[^>]*name="brief"[^>]*aria-label="Choose an edition"/);
  assert.doesNotMatch(home, /<form\b/, "production CSP blocks form submissions");
  assert.match(home, /<h1>The China Brief<\/h1>/);
});

test("unknown URLs have a real recovery page with both reading paths", () => {
  const missing = readFileSync(new URL("../site/404.html", import.meta.url), "utf8");
  assert.match(missing, /name="robots" content="noindex"/);
  assert.match(missing, /href="\/#brief"/);
  assert.match(missing, /href="\/boards"/);
});

test("returning readers cannot reuse the previous edition of the reader or board renderer", () => {
  const boards = readFileSync(new URL("../site/boards.html", import.meta.url), "utf8");
  const controller = readFileSync(new URL("../site/js/boards.js", import.meta.url), "utf8");
  const revision = home.match(/src="\/brief\.js\?v=([\w.-]+)"/)?.[1];
  assert.ok(revision);
  assert.ok(boards.includes(`/js/boards.js?v=${revision}`));
  assert.ok(controller.includes(`./boards-view.js?v=${revision}`));
  assert.ok(boards.includes(`/boards.css?v=${revision}`));
});

test("readers and agents discover the same copyable RSS subscription URL", () => {
  const url = "https://api.hotlens.ai/brief.xml";
  const guide = readFileSync(new URL("../site/llms.txt", import.meta.url), "utf8");
  assert.ok(home.match(/<link rel="alternate" type="application\/rss\+xml"[^>]*>/)?.[0].includes('href="' + url + '"'));
  assert.ok(home.includes('data-copy="' + url + '"'));
  assert.ok(home.includes('<a href="' + url + '"'));
  assert.ok(guide.includes(url));
});

test("readers can report a correction or share a real use through a public GitHub draft", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  for (const name of ["correction", "usage"]) {
    const link = "https://github.com/liuyewang/hotlens-mcp/issues/new?template=" + name + ".md";
    assert.ok(home.includes('href="' + link + '"'));
    assert.ok(readme.includes("](" + link + ")"));
    const template = readFileSync(new URL("../.github/ISSUE_TEMPLATE/" + name + ".md", import.meta.url), "utf8");
    assert.match(template, /public/i);
    assert.match(template, /private/i);
    assert.match(template, name === "usage" ? /task[\s\S]*result[\s\S]*optional/i : /edition[\s\S]*rank[\s\S]*source/i);
  }
  assert.match(home, /GitHub issues are public/i);
});

test("the bilingual comparison is discoverable and readable without JavaScript", () => {
  const slug = "/weibo-zhihu-power-banks";
  assert.ok(home.includes('href="' + slug + '"'));
  const read = path => readFileSync(new URL("../site/" + path, import.meta.url), "utf8");
  const article = read(slug.slice(1) + ".html");
  assert.ok(article.includes('<link rel="canonical" href="https://hotlens.ai' + slug + '">'));
  assert.ok(read("sitemap.xml").includes("<loc>https://hotlens.ai" + slug + "</loc>"));
  assert.ok(read("llms.txt").includes("https://hotlens.ai" + slug));
  for (const date of ["2026-12-13", "2026-12-14", "2026-12-16"]) {
    assert.ok(article.includes("https://api.hotlens.ai/brief/" + date));
  }
  assert.ok(article.replaceAll("<mark>", "").replaceAll("</mark>", "").includes("拟禁止在飞机上使用充电宝"));
  assert.ok(article.replaceAll("<mark>", "").replaceAll("</mark>", "").includes("仅3C认证的充电宝或不能登机"));
  assert.doesNotMatch(article, /lack exact collection times|On December 14, power banks/i);
  const captures = [...article.matchAll(/Captured <time datetime="([^"]+)">([^<]+)<\/time>/g)];
  assert.equal(captures.length, 4);
  for (const [, iso, label] of captures) {
    const local = new Date(Date.parse(iso) + 8 * 3600_000).toISOString();
    assert.equal(label, "Dec " + local.slice(8, 10) + ", " + local.slice(11, 19) + " Shanghai");
  }
  assert.equal(article.match(/lang="zh-Hans"/g)?.length, 4);
  assert.doesNotMatch(article, /<script\b(?![^>]*application\/ld\+json)/i);
});

test("static readers can follow the dated Douyin example without running the brief app", () => {
  const guide = readFileSync(new URL("../site/llms.txt", import.meta.url), "utf8");
  const html = home.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "");
  const fallback = html.match(/<noscript>([\s\S]*?)<\/noscript>/)?.[1] || "";
  assert.match(fallback, /href="#douyin-history"/);
  assert.match(fallback, /href="https:\/\/api\.hotlens\.ai\/brief\/2026-12-14"/);
  assert.doesNotMatch(html, /Loading the latest English brief/);
  assert.ok(guide.includes("https://hotlens.ai/#douyin-history"));
  const example = html.match(/<div id="douyin-history">([\s\S]*?)<\/div>/)?.[1] || "";
  for (const [day, rank] of [["06", 1], ["07", 11], ["08", 16]]) {
    assert.ok(example.includes('href="https://api.hotlens.ai/brief/2026-12-' + day + '">#' + rank + ' '));
  }
  assert.match(example, /December 15 was unavailable/);
  for (const text of [example, guide]) assert.ok(text.includes("examples/douyin-history.mjs"));
});

test("the homepage and recovery page request the current home stylesheet", async () => {
  const { createHash } = await import("node:crypto");
  const css = readFileSync(new URL("../site/home.css", import.meta.url));
  const version = createHash("sha256").update(css).digest("hex").slice(0, 12);
  const recovery = readFileSync(new URL("../site/404.html", import.meta.url), "utf8");
  for (const html of [home, recovery]) {
    assert.ok(html.includes(`href="/home.css?v=${version}"`), "Update home.css?v=" + version);
  }
});
