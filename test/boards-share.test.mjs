import assert from "node:assert/strict";
import test from "node:test";
import { FakeDocument, FakeElement } from "./helpers/fake-dom.mjs";
import { shareOrCopy } from "../site/js/boards-share.js";

const item = {
  title: "Original headline",
  url: "https://example.com/article/1",
  platform: "douyin",
};

function statusElement() {
  return new FakeElement("p");
}

function fallbackRoot() {
  return new FakeElement("div");
}

test("system share sends title and the original item URL, never a /boards URL", async () => {
  const seen = [];
  const navigatorImpl = { share: async (data) => { seen.push(data); } };
  const status = statusElement();

  const result = await shareOrCopy(item, { navigatorImpl, statusElement: status, fallbackRoot: fallbackRoot() });

  assert.equal(result, "shared");
  assert.deepEqual(seen[0], { title: item.title, url: item.url });
  assert.equal(seen[0].url, item.url);
  assert.ok(!seen[0].url.includes("/boards"), "share payload never uses the aggregator route");
});

test("AbortError cancellation stops before clipboard and reports cancelled", async () => {
  let clipboardCalled = false;
  const navigatorImpl = {
    share: async () => { throw Object.assign(new Error("cancel"), { name: "AbortError" }); },
    clipboard: {
      writeText: async () => { clipboardCalled = true; throw new Error("must not copy after cancel"); },
    },
  };
  const status = statusElement();

  const result = await shareOrCopy(item, { navigatorImpl, statusElement: status, fallbackRoot: fallbackRoot() });

  assert.equal(result, "cancelled");
  assert.equal(clipboardCalled, false, "clipboard must not be touched after user cancel");
  assert.doesNotMatch(status.textContent, /copied/i);
});

test("non-abort share failure falls back to clipboard write of the original URL", async () => {
  const written = [];
  const navigatorImpl = {
    share: async () => { throw new Error("share sheet blocked"); },
    clipboard: { writeText: async (url) => { written.push(url); } },
  };
  const status = statusElement();

  const result = await shareOrCopy(item, { navigatorImpl, statusElement: status, fallbackRoot: fallbackRoot() });

  assert.equal(result, "copied");
  assert.deepEqual(written, [item.url]);
});

test("clipboard rejection selects the fallback link through Range/Selection", async () => {
  const doc = new FakeDocument();
  doc.createRange = () => ({ selectNodeContents(node) { this.node = node; } });
  const selection = {
    ranges: [],
    removeAllRanges() { this.ranges = []; },
    addRange(range) { this.ranges.push(range); },
  };
  const navigatorImpl = {
    clipboard: { writeText: async () => { throw new Error("clipboard denied"); } },
  };
  const status = statusElement();
  const root = fallbackRoot();

  const result = await shareOrCopy(item, {
    navigatorImpl,
    statusElement: status,
    fallbackRoot: root,
    documentImpl: doc,
    selection,
  });

  assert.equal(result, "selected");
  assert.equal(selection.ranges.length, 1, "one range added to the selection");
  const code = root.querySelector("code");
  const link = root.querySelector("a");
  assert.ok(code, "code element with the raw URL");
  assert.equal(code.textContent, item.url);
  assert.ok(link, "manual anchor present");
  assert.equal(link.getAttribute("href"), item.url);
  assert.equal(link.getAttribute("target"), "_blank");
  assert.equal(link.getAttribute("rel"), "noopener noreferrer");
});

test("no selection API shows the original link for manual copy", async () => {
  const doc = new FakeDocument();
  const navigatorImpl = {
    clipboard: { writeText: async () => { throw new Error("clipboard denied"); } },
  };
  const status = statusElement();
  const root = fallbackRoot();

  const result = await shareOrCopy(item, {
    navigatorImpl,
    statusElement: status,
    fallbackRoot: root,
    documentImpl: doc,
    selection: undefined,
  });

  assert.equal(result, "manual");
  assert.match(status.textContent, /Copy this manually/i);
  assert.equal(root.querySelector("a").getAttribute("href"), item.url);
  assert.ok(root.textContent.includes(item.url));
});

test("missing clipboard API falls through to the manual original link", async () => {
  const doc = new FakeDocument();
  const navigatorImpl = { clipboard: {} };
  const status = statusElement();
  const root = fallbackRoot();

  const result = await shareOrCopy(item, {
    navigatorImpl,
    statusElement: status,
    fallbackRoot: root,
    documentImpl: doc,
    selection: undefined,
  });

  assert.equal(result, "manual");
  assert.ok(root.textContent.includes(item.url));
});

test("malicious scheme URL is rejected before share, clipboard, selection or href", async () => {
  let shareCalled = false;
  let clipboardCalled = false;
  const navigatorImpl = {
    share: async () => { shareCalled = true; },
    clipboard: { writeText: async () => { clipboardCalled = true; } },
  };
  const doc = new FakeDocument();
  const selection = { removeAllRanges() {}, addRange() {} };
  const status = statusElement();
  const root = fallbackRoot();

  const result = await shareOrCopy(
    { title: "Bad", url: "javascript:alert(1)" },
    { navigatorImpl, statusElement: status, fallbackRoot: root, documentImpl: doc, selection },
  );

  assert.equal(result, "invalid");
  assert.equal(shareCalled, false, "share must not be called for a bad scheme");
  assert.equal(clipboardCalled, false, "clipboard must not be called for a bad scheme");
  assert.equal(root.querySelector("a"), null, "no executable anchor rendered");
  assert.equal(root.querySelector("code"), null, "no fallback code rendered");
  assert.match(status.textContent, /no valid link/i);
});

test("credentialed HTTPS URL is rejected at the share boundary", async () => {
  let shareCalled = false;
  let clipboardCalled = false;
  const navigatorImpl = {
    share: async () => { shareCalled = true; },
    clipboard: { writeText: async () => { clipboardCalled = true; } },
  };
  const status = statusElement();
  const root = fallbackRoot();

  const result = await shareOrCopy(
    { title: "Creds", url: "https://user:pass@example.com/private" },
    { navigatorImpl, statusElement: status, fallbackRoot: root },
  );

  assert.equal(result, "invalid");
  assert.equal(shareCalled, false);
  assert.equal(clipboardCalled, false);
  assert.equal(root.querySelector("a"), null);
});

test("missing URL is rejected without touching the share chain", async () => {
  let shareCalled = false;
  let clipboardCalled = false;
  const navigatorImpl = {
    share: async () => { shareCalled = true; },
    clipboard: { writeText: async () => { clipboardCalled = true; } },
  };
  const status = statusElement();
  const root = fallbackRoot();

  const result = await shareOrCopy({ title: "No link" }, {
    navigatorImpl,
    statusElement: status,
    fallbackRoot: root,
  });

  assert.equal(result, "invalid");
  assert.equal(shareCalled, false);
  assert.equal(clipboardCalled, false);
  assert.equal(root.textContent, "");
});

test("sharing a publisher homepage keeps the title and identifies the link", async () => {
  const story = { title: "案例", url: "https://www.cyzone.cn" };
  let sent, copied;
  await shareOrCopy(story, { navigatorImpl: { share: data => { sent = data; } } });
  assert.match(sent.text, /案例.*Source homepage/s);
  await shareOrCopy(story, { navigatorImpl: { clipboard: { writeText: text => { copied = text; } } } });
  assert.equal(copied, "案例\nSource homepage: https://www.cyzone.cn/");
});
