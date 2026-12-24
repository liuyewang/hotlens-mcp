import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

const site = new URL("../site/", import.meta.url);
const read = file => readFileSync(new URL(file, site), "utf8");
const pages = [["privacy", "Privacy Policy"], ["terms", "Terms of Service"]];

test("all static pages, including 404 and legal pages, have public legal links without scripts", () => {
  for (const name of readdirSync(site).filter(name => name.endsWith(".html"))) {
    const html = read(name).replace(/<!--[^]*?-->|<script\b[^]*?<\/script>/g, "");
    const footer = html.match(/<footer\b[^>]*>[^]*?<\/footer>/g)?.at(-1);
    assert.ok(footer, name);
    assert.ok(footer.includes('<a href="mailto&#58;support&#64;hotlens.ai">support&#64;hotlens.ai</a>'), name + " support");
    for (const [path, title] of pages) {
      assert.ok(footer.includes('<a href="/' + path + '">' + title + '</a>'), name + " " + path);
    }
    assert.doesNotMatch(footer, /\bhidden\b|<details|display:\s*none/i);
  }
});

test("legal documents have separate canonical URLs, contact, scope and working section links", () => {
  for (const [path, title] of pages) {
    const html = read(path + ".html");
    assert.ok(html.includes('<link rel="canonical" href="https://hotlens.ai/' + path + '">'));
    assert.ok(html.includes("<h1>" + title + "</h1>"));
    // Keep the public address readable without Cloudflare's email decoding script.
    assert.ok(html.includes('<a href="mailto&#58;support&#64;hotlens.ai">support&#64;hotlens.ai</a>'));
    assert.doesNotMatch(html, /support@hotlens\.ai/);
    assert.match(html, /individual/i);
    assert.match(html, /Waffo Pancake/);
    assert.doesNotMatch(html, /\[.*?\]|TODO|example\.com|\{\{|<script/i);
    for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(html.includes('id="' + id + '"'), id);
  }
  assert.match(read("privacy.html"), /localStorage/);
  assert.match(read("terms.html"), /id="refunds"/);
  assert.match(read("terms.html"), /Full refund within 7 days of purchase/);
});

test("the brand and individual operator are described consistently and the preview cannot take payment", () => {
  const [privacy, terms] = pages.map(([path]) => read(path + ".html"));
  for (const html of [privacy, terms]) {
    assert.ok(html.includes("<p>HotLens is operated by an individual based in mainland China."));
    assert.ok(html.includes("Version 1.2"));
  }
  assert.ok(privacy.includes("The operator is the data controller"));
  assert.match(terms, /laws of the People’s Republic of China, subject to mandatory protections/);
  const sample = read("index.html").match(/<article id="story-pack"[^>]*>([^]*?)<\/article>/)?.[1];
  assert.ok(sample);
  assert.match(sample, /US\$9/);
  assert.match(sample, /No payment/i);
  assert.match(sample, /href="\/terms#refunds"/);
  assert.match(sample, /mailto&#58;support&#64;hotlens.ai\?subject=Story%20pack/);
  assert.match(sample, /2026-12-17\/weibo\/3qfmw42n4m6qj/);
  assert.match(sample, /www.dzwww.com\/news\/yw\/202612\/t20261216_18394022.htm/);
  assert.doesNotMatch(sample, /<form|checkout\.|buy now/i);
});

test("editors can check the EV lead and email feedback without starting a purchase", () => {
  const home = read("index.html");
  assert.match(home, /href="#china-ev"/);
  const lead = home.match(/<article id="china-ev"[^>]*>([^]*?)<\/article>/)?.[1];
  assert.ok(lead && home.indexOf(lead) < home.indexOf('<article id="story-pack"'));
  for (const url of ["www.seres.cn/company-news/1523.html", "www.seres.cn/company-news/1530.html",
    "api.hotlens.ai/brief/2026-12-16/weibo/36vp9v5oauo63", "api.hotlens.ai/brief/2026-12-17/zhihu/3sf1nift71hw8"])
    assert.ok(lead.includes('href="https://' + url + '"'), url);
  assert.match(lead, /US\$19 once/);
  assert.ok(lead.includes('href="https://hotlens-payments-live.indie-utility-lab.workers.dev/buy"'));
  assert.match(lead, /Full refund within 7 days/);
  assert.doesNotMatch(lead, /Sales haven’t opened/);
  assert.doesNotMatch(lead, /<form|checkout\.|buy now/i);
  const email = new URL(lead.match(/href="(mailto[^"]+)"/)[1].replaceAll("&#58;", ":").replaceAll("&#64;", "@").replaceAll("&amp;", "&"));
  assert.equal(email.pathname, "support@hotlens.ai");
  assert.match(email.searchParams.get("subject"), /China EV/);
  assert.match(email.searchParams.get("body"), /used or skipped/);
});

test("EV landing, free sample and live checkout describe one edition",async()=>{
  const {purchasePage}=await import("../worker/src/report-purchase.mjs");
  const page=read("china-ev.html");
  for(const html of [page,read("index.html"),await purchasePage(false).text()]){
    for(const term of ["December 21, 2026","US$19","eight source links","Full refund within 7 days"])
      assert.ok(html.includes(term),term);
  }
  assert.equal(page.match(/class="item"/g).length,5);
  assert.ok(page.includes('href="https://www.ithome.com/1/044/602.htm"'));
  assert.ok(page.includes('href="https://hotlens-payments-live.indie-utility-lab.workers.dev/buy"'));
  assert.ok(page.includes("<title>China EV buyer &amp; market signals for importers and dealers | HotLens</title>"));
  assert.ok(page.includes("Check five China EV price, lease and order claims with original Chinese wording, source dates and supplier questions — built for teams importing and selling Chinese EVs."));
  assert.ok(page.includes("China EV Intelligence · Dec 21, 2026 edition"));
  assert.ok(page.includes("<h1>Before you order or pitch a Chinese EV, check what China’s own numbers say.</h1>"));
  assert.ok(page.includes("Five China-market checks on NIO battery-rental pricing, AITO pre-sale vs. launch prices, BYD charging counts, Denza record dates and Zeekr 009 allocation — with original Chinese lines, source dates and questions to ask suppliers."));
  assert.ok(!page.includes("Video title idea") && page.includes("<b>Dealer question</b>"));
  assert.ok(read("index.html").includes("China EV signal brief for importers &amp; dealers · Check NIO’s two prices →"));
  assert.ok(page.includes('>Get the Dec 21 brief · US$19</a>'));
  assert.ok(page.includes("For teams importing, sourcing or selling Chinese EVs: five dated source checks in a 5-page PDF and CSV, 15 supplier and customer questions (including Chinese terms like 电池租用 and 大定), and eight source links."));
  assert.ok(page.includes("One-time December 21, 2026 edition — no future editions or live alerts"));
  assert.ok(page.includes('href="/nio-et5t-prices-2026-12.csv"') && page.includes("Preview a real CSV file (free, no email)"));
  assert.ok(page.includes("One-time US$19 + applicable tax · Full refund within 7 days · Private ZIP download link by email"));
  assert.ok(page.includes("30 minutes") && !page.includes("Delivered by email as a ZIP"));
  assert.ok(page.indexOf("What a direct translation misses — and what the source notes flag") < page.indexOf('<section id="buy">'));
  for (const fact of ["¥170,800", "¥278,800", "locked orders (大定)", "10桩20把闪充枪"])
    assert.ok(page.includes(fact), fact);
  const compareLink = page.match(/<p class="compare-link"><a href="([^"]+)"/)?.[1];
  assert.ok(compareLink?.startsWith("#") && page.includes(`id="${compareLink.slice(1)}"`), compareLink);
});

test("NIO worksheet compares battery options within each trim",()=>{
  const path="nio-et5t-prices-2026-12.csv";
  assert.ok(read("china-ev.html").includes('href="/'+path+'" download'));
  const rows=read(path).trim().split(/\r?\n/).slice(1);
  assert.equal(rows.length,3);
  for(const row of rows){
    const [date,zh,en,rental,purchase,gap,source]=row.split(",");
    assert.equal(date,"2026-12-19");
    assert.ok(zh && en);
    assert.equal(Number(purchase)-Number(rental),108000);
    assert.equal(Number(gap),108000);
    assert.equal(source,"https://www.ithome.com/1/044/602.htm");
  }
});
