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

test("the individual publisher is identified consistently and the preview cannot take payment", () => {
  const [privacy, terms] = pages.map(([path]) => read(path + ".html"));
  for (const html of [privacy, terms]) assert.match(html, /Guan Hualin[^.]*China/);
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
