import assert from "node:assert/strict";
import test from "node:test";
import { renderFeed } from "../worker/src/brief-rss.ts";
import { auditFeeds } from "../scripts/lib/feed-sync.mjs";

const now = Date.parse("2026-12-16T16:10Z"); // Dec 17 in Shanghai, before publication
const day = { date: "2026-12-16", generated_at: "2026-12-16T01:10:00Z", boards: [{
  platform: "weibo", platform_en: "Weibo", items: [
    { rank: 1, title_en: "A & B", url: "https://example.com/1" },
    { rank: 2, title_en: "Second", url: "https://example.com/2",
      correction: { date: "2026-12-16", note: "Title corrected." } }
  ]
}] };

function read(path: string) {
  if (path === "/brief/" + day.date) return Response.json(day);
  if (path.startsWith("/brief/")) return new Response(null, {status: 404});
  return new Response(renderFeed([day], path === "/headlines.xml"), {
    headers: {"content-type": "application/rss+xml; charset=UTF-8", age: "200", "cache-control": "public, max-age=900"}
  });
}

test("reports missing calendar days separately from feed drift", async () => {
  const result = await auditFeeds(read, now);
  assert.deepEqual(result.missing, ["2026-12-17", ...[15,14,13,12,11].map(n => "2026-12-" + n)]);
  assert.deepEqual(result.errors, []);
});

test("detects a missing correction below the preview in just one feed", async () => {
  const stale = structuredClone(day);
  stale.boards[0].items.pop();
  const result = await auditFeeds(path => path === "/headlines.xml"
    ? new Response(renderFeed([stale], true), {headers: read(path).headers}) : read(path), now);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /headlines.xml.*2026-12-16.*700s/);
});

test("service errors, wrong dates and empty weeks cannot pass as feed parity", async () => {
  for (const bad of [new Response(null, {status: 503}), Response.json(day), new Response(null, {status: 404})]) {
    await assert.rejects(auditFeeds(() => bad.clone(), now), /503|date|empty/i);
  }
});

test("rejects an HTML fallback or outage even when the other endpoint is healthy", async () => {
  for (const response of [new Response("<html></html>"), new Response(null, {status: 503})]) {
    const result = await auditFeeds(path => path === "/brief.xml" ? response : read(path), now);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0], /brief.xml expected RSS/);
  }
});

test("detects stale entries for missing dates and does not invent cache age", async () => {
  const extra = { ...day, date: "2026-12-15", generated_at: "2026-12-15T01:10:00Z" };
  const result = await auditFeeds(path => path === "/brief.xml"
    ? new Response(renderFeed([day, extra]), { headers: {"content-type": "application/rss+xml", "cache-control": "max-age=900"} })
    : read(path), now);
  assert.deepEqual(result.errors, ["/brief.xml differs: 2026-12-15"]);
});
