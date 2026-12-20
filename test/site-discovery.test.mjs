import { storyKey } from "../site/js/story-key.js";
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

test("readers and agents discover the same copyable RSS subscription URL", () => {
  const guide = readFileSync(new URL("../site/llms.txt", import.meta.url), "utf8");
  for (const feed of ["brief", "headlines"]) {
    const url = "https://api.hotlens.ai/" + feed + ".xml";
    assert.ok(home.match(/<link rel="alternate" type="application\/rss\+xml"[^>]*>/g).some(tag => tag.includes('href="' + url + '"')));
    assert.ok(home.includes('data-copy="' + url + '"'));
    assert.ok(home.includes('<a href="' + url + '"'));
    assert.ok(guide.includes(url));
  }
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
  assert.ok(article.includes('id="dec-17"'));
  assert.ok(article.includes('id="documents"'));
  assert.ok(read("llms.txt").includes(slug + "#documents"));
  for (const file of ["t20151105_11173.html", "t20261211_232202.html", "P020261211592297363556.pdf"]) {
    assert.ok([...article.matchAll(/href="(https:\/\/www\.caac\.gov\.cn\/[^"]+)"/g)].some(([, href]) => new URL(href).pathname.endsWith("/" + file)), file);
  }
  assert.match(article, /2027.{0,80}month and day/);
  const records = [...article.matchAll(/(<div class="label">[\s\S]*?<p class="links">.*?<\/p>)/g)];
  assert.equal(records.length, 6);
  for (const [, section] of records) {
    const [, board, rank, day] = section.match(/(Weibo|Zhihu) Hot .*?#(\d+) · Dec (\d+) edition/);
    const original = section.match(/lang="zh-Hans">(.+?)<\/p>/)[1].replaceAll(/<\/?mark>/g, "");
    const url = section.match(/class="links"><a href="([^"]+)"/)[1];
    const key = storyKey({ rank: Number(rank), original, url });
    assert.ok(section.includes(`href="https://api.hotlens.ai/brief/2026-12-${day}/${board.toLowerCase()}/${key}"`));
  }
  assert.ok(article.replaceAll("<mark>", "").replaceAll("</mark>", "").includes("拟禁止在飞机上使用充电宝"));
  assert.ok(article.replaceAll("<mark>", "").replaceAll("</mark>", "").includes("仅3C认证的充电宝或不能登机"));
  assert.doesNotMatch(article, /lack exact collection times|On December 14, power banks/i);
  const captures = [...article.matchAll(/Captured <time datetime="([^"]+)">([^<]+)<\/time>/g)];
  assert.equal(captures.length, 6);
  for (const [, iso, label] of captures) {
    const local = new Date(Date.parse(iso) + 8 * 3600_000).toISOString();
    assert.equal(label, "Dec " + local.slice(8, 10) + ", " + local.slice(11, 19) + " Shanghai");
  }
  assert.equal(article.match(/<p lang="zh-Hans"/g)?.length, 6);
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
    const key = storyKey({ rank, original: "#我要上热门 #养狗欢乐多 #不养狗不知其乐", url: "https://www.douyin.com/video/7714363336838638763" });
    assert.ok(example.includes('href="https://api.hotlens.ai/brief/2026-12-' + day + '/douyin/' + key + '">#' + rank + ' '));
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

test("downloadable Douyin observations reproduce the published sample without rounding IDs", () => {
  const file = "douyin-ranks-2026-12-06-to-16.csv";
  assert.ok(home.includes('href="/' + file + '" download'));
  for (const path of ["../README.md", "../site/llms.txt"]) {
    assert.ok(readFileSync(new URL(path, import.meta.url), "utf8").includes("https://hotlens.ai/" + file));
  }
  const [header, ...rows] = readFileSync(new URL("../site/" + file, import.meta.url), "utf8").trim().split(/\r?\n/);
  assert.equal(header, "edition,rank,video_url,captured_utc,generated_utc,edition_url");
  assert.equal(rows.length, 199);
  const ranks = new Map();
  const editions = new Set();
  const seen = new Set();
  for (const line of rows) {
    const [day, rank, url, capture, generated, source] = line.split(",");
    assert.match(day, /^2026-12-(0[6-9]|1[0-46])$/);
    assert.match(rank, /^[1-9]\d*$/);
    assert.match(url, /^https:\/\/www\.douyin\.com\/video\/\d{19}$/);
    assert.equal(source, "https://api.hotlens.ai/brief/" + day);
    assert.ok(Date.parse(capture) <= Date.parse(generated));
    assert.ok(!seen.has(day + url));
    editions.add(day);
    seen.add(day + url);
    if (!ranks.has(url)) ranks.set(url, new Set());
    ranks.get(url).add(rank);
  }
  assert.equal(editions.size, 10);
  assert.equal(ranks.size, 152);
  assert.equal([...ranks.values()].filter(set => set.size > 1).length, 36);
  assert.deepEqual([...ranks.get("https://www.douyin.com/video/7714363336838638763")], ["1", "11", "16"]);
});

test("Douyin dataset page matches the public CSV, including the two kinds of gaps", () => {
  const read = file => readFileSync(new URL("../site/" + file, import.meta.url), "utf8");
  const slug = "douyin-rankings-dec-2026";
  const page = read(slug + ".html");
  const data = JSON.parse(page.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)[1]);
  assert.equal(data["@type"], "Dataset");
  assert.ok(page.includes(data.name) && data.description.length > 50);
  assert.equal(data.url, "https://hotlens.ai/" + slug);
  assert.ok(read("sitemap.xml").includes("<loc>" + data.url + "</loc>"));
  assert.ok(home.includes('href="/' + slug + '"'));
  assert.ok(read("llms.txt").includes(data.url));
  const file = "douyin-ranks-2026-12-06-to-16.csv";
  assert.equal(data.distribution.contentUrl, "https://hotlens.ai/" + file);
  assert.equal(data.distribution.encodingFormat, "text/csv");
  assert.ok(page.includes('href="/' + file + '" download'));
  const rows = read(file).trim().split(/\r?\n/).slice(1).map(line => line.split(","));
  assert.equal(data.temporalCoverage, [rows[0][3], rows.at(-1)[3]].join("/"));
  const counts = new Map();
  for (const [,,url] of rows) counts.set(url, (counts.get(url) || 0) + 1);
  assert.deepEqual([1,2,3,4,5].map(n => [...counts.values()].filter(x => x === n).length), [116,27,8,0,1]);
  const video = [...counts].find(([,n]) => n === 5)[0];
  assert.ok(page.includes('href="' + video + '"'));
  for (let day = 10; day <= 16; day++) {
    const edition = rows.filter(row => row[0] === "2026-12-" + day);
    const match = edition.find(row => row[2] === video);
    const key = match && storyKey({ rank: Number(match[1]), original: "女生沉浸式第一视角带你体验重庆金佛山飞拉达！#运动相机 #大疆actino6 #国庆 #旅行 #金佛山飞拉达", url: video });
    const expected = match ? '<a href="' + match[5] + '/douyin/' + key + '">#' + match[1] + '</a>'
      : edition.length ? '<span aria-label="Absent from sample">–</span>' : '<span aria-label="Edition unavailable">?</span>';
    assert.ok(page.includes("<li>" + day + expected + "</li>"));
  }
});

test("direct visitors can report use and corrections without forwarding searches or private details", () => {
  for (const [page, subject] of [
    ["boards", "Boards"],
    ["weibo-hot-search-api", "Weibo API guide"],
    ["weibo-phrases", "Weibo phrases"],
    ["weibo-zhihu-power-banks", "Power bank comparison"],
    ["byd-flash-charging-stations", "BYD charging units"],
    ["douyin-rankings-dec-2026", "Douyin dataset Dec 2026"],
  ]) {
    const html = readFileSync(new URL("../site/" + page + ".html", import.meta.url), "utf8");
    assert.match(html, /GitHub issues are public/);
    const drafts = [...html.matchAll(/<a href="([^"]+issues\/new\?[^"]+)" rel="noreferrer">/g)];
    const expected = [["usage.md", "Use case"], ["correction.md", "Correction"]];
    if (page === "douyin-rankings-dec-2026") expected.push(["research.md", "Research"]);
    assert.equal(drafts.length, expected.length, page);
    const links = drafts.map(([, href]) => new URL(href.replaceAll("&amp;", "&")));
    for (const [template, label] of expected) {
      const link = links.find(u => u.searchParams.get("template") === template);
      assert.equal(link.origin + link.pathname, "https://github.com/liuyewang/hotlens-mcp/issues/new");
      assert.deepEqual([...link.searchParams], [["template", template], ["title", "[" + label + "] " + subject]]);
    }
  }
});

test("next-day chart checks each starting rank against the very next calendar edition", () => {
  const read = file => readFileSync(new URL("../site/" + file, import.meta.url), "utf8");
  const page = read("douyin-rankings-dec-2026.html");
  const days = new Map();
  for (const line of read("douyin-ranks-2026-12-06-to-16.csv").trim().split(/\r?\n/).slice(1)) {
    const [date, rank, url] = line.split(",");
    const day = Number(date.slice(-2));
    if (!days.has(day)) days.set(day, new Map());
    days.get(day).set(url, Number(rank));
  }
  const pairs = [...page.matchAll(/<details data-day="(\d+)">([\s\S]*?)<\/details>/g)];
  assert.deepEqual(pairs.map(m => Number(m[1])), [6,7,8,9,10,11,12,13]);
  const matched = new Set();
  let up = 0, same = 0, down = 0;
  for (const [, date, row] of pairs) {
    const start = days.get(+date), end = days.get(+date + 1);
    assert.equal(start.size, 20);
    assert.equal(end.size, 20);
    const cells = [...row.matchAll(/<i class="(hit|miss)"><\/i>/g)];
    assert.equal(cells.length, 20);
    const links = [...row.matchAll(/href="([^"]+)">#(\d+) → #(\d+)<\/a>/g)];
    const matches = [...start].filter(([url]) => end.has(url));
    assert.equal(links.length, matches.length);
    assert.ok(row.includes(`Dec ${date} → ${+date + 1}`));
    assert.ok(row.includes(`>${matches.length} / 20<`));
    for (const [url, rank] of start) {
      assert.equal(cells[rank-1][1], end.has(url) ? "hit" : "miss");
      if (!end.has(url)) continue;
      const next = end.get(url);
      assert.ok(links.some(([,href,a,b]) => href === url && +a === rank && +b === next));
      matched.add(url);
      if (next < rank) up++;
      else if (next === rank) same++;
      else down++;
    }
  }
  assert.deepEqual([matched.size,up,same,down], [33,14,2,24]);
  assert.match(page, /40 of 160/);
  assert.ok(page.includes("examples/douyin-next-day.sql"));
});

test("Weibo API guide links two distinct observations of the same search and both examples", () => {
  const read = file => readFileSync(new URL("../site/" + file, import.meta.url), "utf8");
  const slug = "/weibo-hot-search-api";
  assert.ok(home.includes('href="' + slug + '"'));
  for (const page of [read("sitemap.xml"), read("llms.txt")]) assert.ok(page.includes("https://hotlens.ai" + slug));
  const guide = read(slug.slice(1) + ".html");
  assert.ok(guide.includes('rel="canonical" href="https://hotlens.ai' + slug + '"'));
  for (const [day, key, stamp] of [["10","wl9vpv5nnvq3","09T14:00:10.694Z"],["11","x9yoa1663jt","10T14:00:10.232Z"]]) {
    assert.ok(guide.includes("https://api.hotlens.ai/brief/2026-12-" + day + "/weibo/" + key));
    assert.ok(guide.includes('datetime="2026-12-' + stamp + '"'));
  }
  for (const file of ["weibo_snapshot.py", "trend_pulse_weibo.py"]) {
    assert.ok(guide.includes("/examples/" + file));
    assert.ok(read("../examples/" + file).includes("weibo"));
  }
});

test("Weibo sampling distinguishes an exact repeat from related searches", () => {
  const guide = readFileSync(new URL("../site/weibo-hot-search-api.html", import.meta.url), "utf8");
  assert.match(guide, /160 starting positions/);
  for (const [day, key, term] of [
    [12, "1lei1clef726v", "一文速览中央经济工作会议要点"],
    [13, "3m78rrx5wpnnn", "中央经济工作会议民生看点"],
    [14, "1r6gbauh7xhbp", "中央经济工作会议五个深意"]
  ]) {
    assert.ok(guide.includes(`https://api.hotlens.ai/brief/2026-12-${day}/weibo/${key}`));
    assert.ok(guide.includes(term));
  }
  assert.ok(guide.includes("examples/weibo_repeats.py"));
});

test("Weibo language practice pairs each phrase with the dated ranking", () => {
  const read = path => readFileSync(new URL("../site/" + path, import.meta.url), "utf8");
  const slug = "/weibo-phrases";
  assert.ok(home.includes('href="' + slug + '"'));
  for (const path of ["sitemap.xml", "llms.txt"]) assert.ok(read(path).includes("https://hotlens.ai" + slug));
  const html = read("weibo-phrases.html");
  assert.ok(html.includes('rel="canonical" href="https://hotlens.ai' + slug + '"'));
  const sections = html.match(/<section\b[^>]*>[\s\S]*?<\/section>/g);
  assert.equal(sections.length, 3);
  for (const [phrase, rank, id] of [["头都大了",13,"20fnahbiy5cpw"],["变味",5,"2qqp41hcf3uqb"],["人间富贵花",16,"17fy3wg7ae0p9"]]) {
    const part = sections.find(s => s.includes("<mark>" + phrase + "</mark>"));
    assert.ok(part.includes("<details>") && part.includes("<summary>"));
    assert.ok(part.includes("Weibo #" + rank));
    assert.ok(part.includes("https://api.hotlens.ai/brief/2026-12-16/weibo/" + id));
  }
});

test("the unmounted reader has a sourced, explicitly dated example and no inert calendar", () => {
  const fallback = home.match(/<div id="brief-app"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
  assert.match(home, /<div class="edition" hidden>/);
  assert.match(fallback, /Archive example/);
  assert.match(fallback, /id="story" class="story-help"[^]*api\.hotlens\.ai\/brief\/\{brief\}\/\{board\}\/\{story\}[^]*Archive example/);
  const css = readFileSync(new URL("../site/home.css", import.meta.url), "utf8");
  assert.match(css, /\.story-help:target ~ \*\s*\{\s*display: none/);
  assert.match(fallback, /2026-12-05T14:00:21.481Z/);
  const original = "#我要上热门 #养狗欢乐多 #不养狗不知其乐";
  const url = "https://www.douyin.com/video/7714363336838638763";
  const key = storyKey({ rank: 1, original, url });
  assert.ok(fallback.includes(original) && fallback.includes(url));
  assert.ok(fallback.includes("https://api.hotlens.ai/brief/2026-12-06/douyin/" + key));
  assert.match(fallback, /href="https:\/\/api\.hotlens\.ai\/brief"/);
  assert.match(fallback, /AI-translated/);
});

test("related studies and language examples have direct links to existing sections", () => {
  const read = slug => readFileSync(new URL("../site/" + slug + ".html", import.meta.url), "utf8");
  for (const [from, to, section] of [
    ["douyin-rankings-dec-2026", "weibo-hot-search-api", "repeat"],
    ["weibo-hot-search-api", "douyin-rankings-dec-2026", "next-day"],
    ["weibo-phrases", "weibo-zhihu-power-banks", "weibo"],
    ["weibo-zhihu-power-banks", "weibo-phrases", "changed"],
  ]) {
    assert.ok(read(from).includes('href="/' + to + '#' + section + '"'), from);
    assert.equal(read(to).split('id="' + section + '"').length, 2, to);
  }
});

test("each sitemap landing page advertises both named RSS feeds, daily first", () => {
  const sitemap = readFileSync(new URL("../site/sitemap.xml", import.meta.url), "utf8");
  const pages = [...sitemap.matchAll(/<loc>https:\/\/hotlens\.ai\/([^<]*)<\/loc>/g)];
  assert.ok(pages.length);
  for (const [, path] of pages) {
    const html = readFileSync(new URL("../site/" + (path || "index") + ".html", import.meta.url), "utf8");
    const feeds = html.split("</head>")[0].match(/<link rel="alternate" type="application\/rss\+xml"[^>]*>/g) || [];
    assert.deepEqual(feeds, [
      '<link rel="alternate" type="application/rss+xml" title="HotLens daily brief" href="https://api.hotlens.ai/brief.xml">',
      '<link rel="alternate" type="application/rss+xml" title="HotLens headlines by board" href="https://api.hotlens.ai/headlines.xml">',
    ], path);
  }
});

test("the Douyin citation downloads describe the dataset and point to the reproducible import", () => {
  const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const slug = "douyin-rankings-dec-2026";
  const page = read("site/" + slug + ".html");
  const metadata = JSON.parse(page.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)[1]);
  const fields = [...page.matchAll(/<meta name="((?:DC|DCTERMS)\.\w+)" content="([^"]+)">/g)];
  for (const [name, expected] of Object.entries({
    "DC.type": "Dataset", "DC.title": metadata.name, "DC.creator": metadata.creator.name,
    "DC.date": metadata.datePublished, "DC.identifier": metadata.url, "DCTERMS.abstract": metadata.description,
  })) {
    assert.deepEqual(fields.filter(m => m[1] === name).map(m => m[2]), [expected], name);
  }
  assert.ok(page.includes('rel="alternate" type="application/x-research-info-systems" href="/' + slug + '.ris"'));
  assert.ok(page.includes('<h2 id="cite">'));
  assert.ok(page.includes('href="/' + slug + '.ris" download'));
  const bib = "https://raw.githubusercontent.com/liuyewang/hotlens-mcp/main/examples/" + slug + ".bib";
  assert.ok(page.includes('href="' + bib + '"'));
  assert.ok(page.includes('href="https://github.com/liuyewang/hotlens-mcp#import-douyin-rankings-into-sugar"'));
  const lines = read("site/" + slug + ".ris").trimEnd().split(/\r?\n/);
  assert.equal(lines[0], "TY  - DATA");
  assert.equal(lines.at(-1), "ER  -");
  for (const field of ["TI  - " + metadata.name, "AU  - " + metadata.creator.name,
    "DA  - " + metadata.datePublished.replaceAll("-", "/"), "UR  - " + metadata.url]) {
    assert.equal(lines.filter(l => l === field).length, 1, field);
  }
  assert.ok(read("site/llms.txt").includes(metadata.url + "#cite"));
});

test("December evening captures explain the Douyin gap without creating a new edition", () => {
  const file = "douyin-evening-captures-2026-12-14-to-15.csv";
  const read = name => readFileSync(new URL("../site/" + name, import.meta.url), "utf8");
  const [header, ...lines] = read(file).trim().split(/\r?\n/);
  assert.equal(header, "captured_utc,rank,video_url");
  assert.equal(lines.length, 58);
  const captures = new Map();
  for (const line of lines) {
    const [time, rank, url] = line.split(",");
    assert.match(url, /^https:\/\/www\.douyin\.com\/video\/\d{19}$/);
    if (!captures.has(time)) captures.set(time, []);
    const list = captures.get(time);
    assert.equal(Number(rank), list.length + 1);
    assert.ok(!list.includes(url));
    list.push(url);
  }
  assert.deepEqual([...captures.keys()], ["2026-12-14T14:00:10.317Z", "2026-12-15T12:00:17.438Z", "2026-12-15T14:00:17.139Z"]);
  const [first, second, third] = [...captures.values()];
  const main = read("douyin-ranks-2026-12-06-to-16.csv").trim().split(/\r?\n/).slice(1).map(line => line.split(","));
  assert.ok(!main.some(row => captures.has(row[3]) || row[0] === "2026-12-15"));
  const morning = main.filter(row => row[3] === "2026-12-16T00:00:21.636Z");
  assert.equal(morning.length, 19);
  assert.deepEqual(second, third);
  assert.deepEqual(third, morning.map(row => row[2]));
  assert.equal(first.filter(url => second.includes(url)).length, 6);
  assert.equal(first[15], "https://www.douyin.com/video/7683484394523619200");
  assert.equal(second[14], first[15]);
  const page = read("douyin-rankings-dec-2026.html");
  assert.ok(page.includes('href="/' + file + '" download'));
  assert.ok(page.includes('id="evening-captures"'));
  assert.ok(read("llms.txt").includes("https://hotlens.ai/" + file));
});

test("IShowSpeed case separates the event, capture and edition dates and links the exact clip", () => {
  const read = file => readFileSync(new URL("../site/" + file, import.meta.url), "utf8");
  const page = read("douyin-rankings-dec-2026.html");
  const section = page.match(/<section id="ishowspeed">([\s\S]*?)<\/section>/)?.[1];
  assert.ok(section && page.includes('href="#ishowspeed"'));
  assert.ok(read("llms.txt").includes("https://hotlens.ai/douyin-rankings-dec-2026#ishowspeed"));
  assert.match(section, /Dec 7/);
  assert.match(section, /Dec 16.*甲亢哥.*IShowSpeed/);
  const video = "https://www.douyin.com/video/7716775976273107698";
  const original = "既然让甲亢哥给我出难题，那这个球抛得再高我也得接住了！让他感受一下乒乓球的魅力！ #甲亢哥 #许昕 #乒乓球";
  const rows = read("douyin-ranks-2026-12-06-to-16.csv").trim().split(/\r?\n/)
    .map(line => line.split(",")).filter(row => row[2] === video);
  assert.equal(rows.length, 3);
  assert.ok(section.includes('href="' + video + '"'));
  for (const [date, rank, url, stamp,, edition] of rows) {
    const key = storyKey({ rank: Number(rank), original, url });
    const day = Number(stamp.slice(8, 10));
    assert.ok(section.includes(`<time datetime="${stamp}">Dec ${day}</time>`));
    assert.ok(section.includes(`href="${edition}/douyin/${key}">#${rank} · Dec ${Number(date.slice(8))} edition</a>`));
  }
});

test("Bilibili citations distinguish a reused capture from a different video", () => {
  const sample = home.match(/<div id="bilibili-history">([\s\S]*?)<\/div>/)?.[1];
  assert.ok(sample);
  const guide = readFileSync(new URL("../site/llms.txt", import.meta.url), "utf8");
  assert.ok(guide.includes("https://hotlens.ai/#bilibili-history"));
  const teaser = { original: "《原神》安娜丝塔夏角色PV——「一夜安眠」", url: "https://www.bilibili.com/video/av117755336465146/" };
  const trailer = { original: "《原神》角色预告-「安娜丝塔夏：破晓」", url: "https://www.bilibili.com/video/av117782280675027/" };
  for (const [day, rank, video] of [[11,5,teaser],[12,5,teaser],[13,2,teaser],[14,18,teaser],[16,3,trailer]]) {
    const key = storyKey({ ...video, rank });
    assert.ok(sample.includes('href="' + video.url + '"'));
    assert.ok(sample.includes('href="https://api.hotlens.ai/brief/2026-12-' + day + '/bilibili/' + key + '"'));
  }
  assert.match(sample, /2026-12-10T14:00:27.021Z/);
  assert.match(sample, /one observation/i);
  assert.match(sample, /different video/i);
});

test("research requests ask about a real task without inviting private briefs or payment", () => {
  const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const form = read(".github/ISSUE_TEMPLATE/research.md");
  assert.match(form, /public[\s\S]*private/i);
  assert.match(form, /last[\s\S]*tried[\s\S]*optional/i);
  assert.match(form, /no payment/i);
  assert.ok(read("README.md").includes("](https://github.com/liuyewang/hotlens-mcp/issues/new?template=research.md)"));
});

test("readers can ask for research by email without posting client details on GitHub", () => {
  for (const [page, topic] of [["index", "China trends"], ["boards", "Board comparison"], ["douyin-rankings-dec-2026", "Douyin rankings"]]) {
    const html = readFileSync(new URL("../site/" + page + ".html", import.meta.url), "utf8")
      .replaceAll("&#58;", ":").replaceAll("&#64;", "@");
    const request = html.match(/<p[^>]*>[^<]*<a href="(mailto:[^"]+)">support@hotlens.ai<\/a>[^<]*<\/p>/);
    assert.ok(request, page);
    const link = new URL(request[1]);
    assert.equal(link.pathname, "support@hotlens.ai");
    assert.equal(link.search, "?subject=" + encodeURIComponent("Research - " + topic));
    assert.match(request[0], /no charge to ask/i);
    assert.match(request[0], /private details/i);
  }
});

test("the Douyin CSV and its machine-readable description point to the same version of the reuse terms", () => {
  const read = file => readFileSync(new URL("../site/" + file, import.meta.url), "utf8");
  const page = read("douyin-rankings-dec-2026.html");
  const data = JSON.parse(page.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)[1]);
  const license = "https://hotlens.ai/terms#use-v1-0";
  assert.equal(data.license, license);
  assert.ok(page.includes('<meta name="DCTERMS.license" content="' + license + '">'));
  const actions = page.slice(page.indexOf("Download 199 rankings"), page.indexOf('<details id="python">'));
  assert.ok(actions.includes('href="' + license + '"'));
  assert.match(actions, /credit HotLens/i);
  assert.ok(read("llms.txt").includes(license));
  const terms = read("terms.html");
  assert.match(terms, /Version 1\.0 · Effective/);
  const section = terms.match(/<section id="use-v1-0">([\s\S]*?)<\/section>/)[1];
  assert.match(section, /id="use".*Permitted use/);
  assert.match(section, /Attribute HotLens.*using our datasets/);
  assert.match(section, /Other parties retain their rights/);
});

test("the Weibo language examples lead readers to a working export section", () => {
  const read = slug => readFileSync(new URL("../site/" + slug + ".html", import.meta.url), "utf8");
  assert.ok(read("weibo-phrases").includes('href="/weibo-hot-search-api#python"'));
  assert.ok(read("weibo-hot-search-api").includes('<h2 id="python">'));
});

test("the Xu Fei correction separates the capture, edition and edit and links the language evidence", () => {
  const read = path => readFileSync(new URL("../site/" + path, import.meta.url), "utf8");
  const html = read("weibo-phrases.html");
  const note = html.match(/<aside id="chuan"[^>]*>([\s\S]*?)<\/aside>/)?.[1];
  assert.ok(note);
  assert.ok(note.replace(/<[^>]+>/g, "").includes("声生不息全员串许飞"));
  assert.match(note, /chuàn/);
  assert.match(note, /teas/i);
  assert.match(note, /2026-12-11T14:00:11.082Z/);
  assert.match(note, /2026-12-17/);
  for (const url of ["api.hotlens.ai/brief/2026-12-12/weibo/284af6t01m2aa",
    "weibo.com/2/detail/5375097549622077", "www.sina.cn/news/detail/5375093678019407.html"]) {
    assert.ok(note.includes('href="https://' + url + '"'));
  }
  assert.ok(home.includes('href="/weibo-phrases#chuan"'));
  assert.ok(read("llms.txt").includes("https://hotlens.ai/weibo-phrases#chuan"));
});

test("the EV sample offers a bilingual source sheet distinguishing claims from observations", () => {
  const file = "aito-m7-sources-2026-12.csv";
  const sample = home.match(/<article id="china-ev"[^>]*>([^]*?)<\/article>/)?.[1];
  assert.ok(sample.includes('href="/' + file + '" download'));
  const readSite = name => readFileSync(new URL("../site/" + name, import.meta.url), "utf8");
  assert.ok(readSite("llms.txt").includes("https://hotlens.ai/" + file));
  const [header, ...rows] = readSite(file).trim().split(/\r?\n/).map(line => line.split(","));
  assert.deepEqual(header, ["source","published_or_captured","chinese_search_term","english_note","unresolved_question","source_url"]);
  assert.equal(rows.length, 6);
  for (const row of rows) {
    assert.equal(row.length, header.length);
    assert.ok(row.every(cell => cell.trim() && !/^[=+@-]/.test(cell)));
    assert.match(row[2], /\p{Script=Han}/u);
    assert.ok(row[4].endsWith("?"));
    assert.ok(sample.includes('href="' + row[5] + '"'));
  }
  const prices = rows.slice(0,2).map(row => Number(row[3].match(/\d{6}/)[0]));
  assert.equal(prices[0] - prices[1], 20000);
  assert.match(rows[2][3], /firm orders/);
  assert.match(rows[3][3], /equipment/);
  assert.deepEqual(rows.slice(4).map(r => r.slice(0,2)), [
    ["Weibo #11","2026-12-16T00:00:21.397Z"], ["Zhihu #17","2026-12-17T00:00:21.520Z"]
  ]);
});

test("BYD source check distinguishes the national milestone from one site’s equipment", () => {
  const path = "/byd-flash-charging-stations";
  const read = name => readFileSync(new URL("../site/" + name, import.meta.url), "utf8");
  const article = readFileSync(new URL("../site" + path + ".html", import.meta.url), "utf8");
  assert.ok(home.includes('href="' + path + '"'));
  for (const file of ["sitemap.xml", "llms.txt"]) assert.ok(read(file).includes("https://hotlens.ai" + path));
  for (const snippet of ["10,000", "332 cities", "10桩20把闪充枪", "10 dispensers", "20 connectors",
    "https://static.cninfo.com.cn/finalpage/2026-09-11/1225560404.PDF",
    "https://www.lhihg.com/news/detail.html?id=321&amp;menu=1", 'href="/#china-ev"']) {
    assert.ok(article.includes(snippet), snippet);
  }
});

test("BYD readers can copy source notes and privately answer the price question", () => {
  const page = readFileSync(new URL("../site/byd-flash-charging-stations.html", import.meta.url), "utf8");
  assert.ok(page.includes("Copy script and sources"));
  assert.ok(page.includes('id="script-note" readonly'));
  assert.ok(page.includes('role="status"'));
  assert.ok(page.includes("US$19") && page.includes('href="/#issue-heading"'));
  const mail = page.match(/href="(mailto&#58;support&#64;hotlens.ai\?[^"]+)"/)?.[1];
  const draft = new URL(mail.replace("&#58;", ":").replace("&#64;", "@").replaceAll("&amp;", "&"));
  assert.equal(draft.pathname, "support@hotlens.ai");
  assert.match(draft.searchParams.get("subject"), /BYD/);
  assert.match(draft.searchParams.get("body"), /US\$19/);
  assert.deepEqual([...draft.searchParams.keys()], ["subject", "body"]);
});
