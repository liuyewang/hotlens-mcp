import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  parseGateReport,
  measuredHostsFromSnapshot,
  imgSrcDeclaredHosts,
  reviewPolicy,
} from "../scripts/lib/boards-image-policy.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const disabledReport = [
  "IMAGE_ENABLED=false",
  "IMAGE_HOSTS=[]",
].join("\n");

const enabledReport = [
  "IMAGE_ENABLED=true",
  'IMAGE_HOSTS=["xhs.example"]',
].join("\n");

test("parseGateReport reads the enable flag and approved host list", () => {
  const off = parseGateReport(disabledReport);
  assert.equal(off.enabled, false);
  assert.deepEqual(off.gateHosts, []);

  const on = parseGateReport(enabledReport);
  assert.equal(on.enabled, true);
  assert.deepEqual(on.gateHosts, ["xhs.example"]);
});

test("parseGateReport tolerates a malformed host list and falls back to empty", () => {
  const broken = "IMAGE_ENABLED=true\nIMAGE_HOSTS=not-json";
  const parsed = parseGateReport(broken);
  assert.equal(parsed.enabled, true);
  assert.deepEqual(parsed.gateHosts, []);
});

test("measuredHostsFromSnapshot collects only unique https thumbnail hosts", () => {
  const boards = [
    {
      items: [
        { thumbnail: "https://a.example/1.webp" },
        { thumbnail: "https://a.example/2.webp" },
        { thumbnail: "https://b.example/cover.jpg" },
        { thumbnail: "http://c.example/plain.png" },
        { thumbnail: "data:image/png;base64,xxxx" },
        { thumbnail: "javascript:alert(1)" },
        { thumbnail: "" },
        { thumbnail: null },
      ],
    },
    { items: [] },
  ];
  assert.deepEqual(measuredHostsFromSnapshot(boards), ["a.example", "b.example"]);
  assert.deepEqual(measuredHostsFromSnapshot(null), []);
});

test("imgSrcDeclaredHosts strips self/data tokens and keeps remote hosts", () => {
  const csp = "default-src 'self'; connect-src 'self' https://api.hotlens.ai; img-src 'self' data: a.example b.example; script-src 'self'";
  assert.deepEqual(imgSrcDeclaredHosts(csp), ["a.example", "b.example"]);
  assert.deepEqual(imgSrcDeclaredHosts("default-src 'self'"), []);
});

test("gate disabled allows no remote image host even when the snapshot has thumbnails", () => {
  const csp = "img-src 'self' data:";
  const review = reviewPolicy({
    cspLine: csp,
    enabled: false,
    measuredHosts: ["douyinpic.example"],
    gateHosts: [],
  });
  assert.equal(review.ok, true);
  assert.deepEqual(review.expected, []);
  assert.deepEqual(review.committed, []);
});

test("gate disabled still rejects a Xiaohongshu/rebang host committed to img-src", () => {
  const csp = "img-src 'self' data: xhs.example rebang.today";
  const review = reviewPolicy({
    cspLine: csp,
    enabled: false,
    measuredHosts: [],
    gateHosts: [],
  });
  assert.equal(review.ok, false);
  assert.match(review.errors.join("\n"), /unapproved remote image host/);
  assert.ok(review.errors.some((e) => e.includes("xhs.example")));
  assert.ok(review.errors.some((e) => e.includes("rebang.today")));
});

test("gate enabled approves the union of verified measured hosts and gate hosts", () => {
  const csp = "img-src 'self' data: a.example b.example";
  const review = reviewPolicy({
    cspLine: csp,
    enabled: true,
    measuredHosts: ["b.example"],
    gateHosts: ["a.example"],
  });
  assert.equal(review.ok, true);
  assert.deepEqual(review.expected, ["a.example", "b.example"]);
});

test("reviewPolicy catches a missing approved host and an extra unapproved host", () => {
  const review = reviewPolicy({
    cspLine: "img-src 'self' data: a.example c.example",
    enabled: true,
    measuredHosts: ["b.example"],
    gateHosts: ["a.example"],
  });
  assert.equal(review.ok, false);
  assert.ok(review.errors.some((e) => e.includes("missing from CSP: b.example")));
  assert.ok(review.errors.some((e) => e.includes("unapproved remote image host in CSP: c.example")));
});

test("reviewPolicy rejects wildcard or builtin fallback tokens in img-src", () => {
  for (const token of ["*", "https:"]) {
    const review = reviewPolicy({
      cspLine: `img-src 'self' data: ${token}`,
      enabled: true,
      measuredHosts: [],
      gateHosts: [],
    });
    assert.equal(review.ok, false, `token ${token} must be rejected`);
    assert.match(review.errors.join("\n"), /wildcard/);
  }
});

test("committed /boards img-src matches the gate decision against an empty measured snapshot", () => {
  const headers = read("site/_headers");
  const boardsBlock = headers.split("/boards\n")[1];
  assert.ok(boardsBlock, "/boards route block present");
  const cspLine = boardsBlock.split("\n").find((line) => line.includes("Content-Security-Policy"));
  const gate = parseGateReport(read("docs/reports/HotLens-boards-data-gate-2026-12-04.md"));

  const review = reviewPolicy({
    cspLine,
    enabled: gate.enabled,
    measuredHosts: [],
    gateHosts: gate.gateHosts,
  });
  assert.equal(review.ok, true, review.errors.join("\n"));
  assert.deepEqual(review.committed, []);
});
