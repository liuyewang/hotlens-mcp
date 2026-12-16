import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { makeDocument } from "./helpers/fake-dom.mjs";
import { createBoardsController } from "../site/js/boards.js";

const manifest = JSON.parse(readFileSync(new URL("../site/boards-manifest.json", import.meta.url)));
const douyin = "DpQvNABoNE", bilibili = "74KvxwokxM", weibo = "KqndgxeLl9";
const label = hashid => manifest.boards.find(board => board.hashid === hashid).label;

function board(hashid, count = 18) {
  return {
    hashid,
    source_fetched_at: "2026-12-14T14:00:09Z",
    items: Array.from({ length: count }, (_, index) => ({
      title: label(hashid) + " item " + (index + 1),
      url: "https://example.org/" + hashid + "/" + (index + 1),
      description: index % 2 ? "Music" : "Art",
    })),
  };
}

function response(...boards) {
  return { ok: true, json: async () => ({ data: { boards } }) };
}

function mount(search = "", options = {}) {
  const urls = [], requests = [], saved = new Map();
  const controller = createBoardsController(makeDocument(), {
    manifest,
    location: { search },
    storage: { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) },
    history: { replaceState: (state, _, url) => urls.push({ state: structuredClone(state), url }) },
    fetchImpl: async url => {
      requests.push(url);
      return url.includes("/news?") ? response(board(weibo)) : response(board(douyin), board(bilibili, 26));
    },
    ...options,
  });
  return { controller, ...controller.elements, requests, urls };
}

test("a category selects one available board and a deep link restores another without mixing rankings", async () => {
  for (const [search, id, count] of [["", douyin, 18], ["?category=ent&board=" + bilibili, bilibili, 26]]) {
    const { controller, heading, list, status, platformRow, urls } = mount(search);
    await controller.loadCategory();
    assert.equal(heading.textContent, label(id));
    assert.equal(list.querySelectorAll("article").length, 12);
    assert.ok(list.querySelectorAll(".board-title").every(link => link.textContent.startsWith(label(id))));
    assert.equal(status.textContent, "Showing 12 of " + count + " items");
    assert.deepEqual(platformRow.children.filter(chip => chip.getAttribute("aria-pressed") === "true")
      .map(chip => chip.textContent), [label(id)]);
    assert.equal(urls.at(-1).url, "/boards?category=ent&board=" + id);
  }
});

test("search, status and load more use exactly the same filtered rows and reset the search field", async () => {
  const { controller, list, search, platformRow, loadMore, status, requests, urls } = mount();
  await controller.loadCategory();
  platformRow.children[1].dispatch("click");
  search.value = "mUsIc";
  search.dispatch("input", { target: search });
  assert.equal(status.textContent, "Showing 12 of 13 items");
  assert.equal(list.querySelectorAll("article").length, 12);
  assert.equal(loadMore.hidden, false);
  loadMore.dispatch("click");
  assert.equal(status.textContent, "Showing 13 of 13 items");
  assert.equal(list.querySelectorAll("article").length, 13);
  assert.equal(loadMore.hidden, true);
  assert.equal(list.querySelectorAll(".board-title").at(-1).textContent, "Bilibili item 26");
  search.value = "Douyin";
  search.dispatch("input", { target: search });
  assert.equal(list.querySelectorAll("article").length, 0);
  assert.equal(status.textContent, "Showing 0 of 0 items");
  assert.equal(loadMore.hidden, true);
  list.querySelector("button").dispatch("click");
  assert.equal(search.value, "");
  assert.equal(status.textContent, "Showing 12 of 26 items");
  assert.equal(requests.length, 1);
  assert.ok(!JSON.stringify(urls).includes("mUsIc"));
});

test("board-only links infer the category from the public manifest, explicit compatible categories win", async () => {
  const { controller, heading, requests, urls, search } = mount("?board=" + weibo);
  await controller.loadCategory();
  assert.match(requests[0], /snapshot\/news\?boards=50$/);
  assert.equal(heading.textContent, "Weibo");
  assert.equal(urls.at(-1).url, "/boards?category=news&board=" + weibo);
  controller.setQuery("local phrase");
  await controller.setCategory("ent");
  assert.equal(heading.textContent, "Douyin");
  assert.equal(search.value, "");
  assert.deepEqual(urls.at(-1).state, { category: "ent", boardHash: douyin });
  assert.equal(urls.at(-1).url, "/boards?category=ent&board=" + douyin);

  const multi = mount("?category=news&board=WxPub00001", {
    fetchImpl: async () => response(board(weibo), board("WxPub00001")),
  });
  await multi.controller.loadCategory();
  assert.equal(multi.heading.textContent, "WeChat Official Accounts");
  assert.equal(multi.urls.at(-1).url, "/boards?category=news&board=WxPub00001");
});

test("a missing board falls back visibly to the first usable one, while an empty linked board can be retried", async () => {
  const fetchImpl = async () => response(board(douyin, 0), board(bilibili));
  const missing = mount("?category=ent&board=retired", { fetchImpl });
  await missing.controller.loadCategory();
  assert.equal(missing.heading.textContent, "Bilibili");
  assert.match(missing.status.textContent, /requested board is unavailable/i);
  assert.equal(missing.urls.at(-1).url, "/boards?category=ent&board=" + bilibili);

  const empty = mount("?category=ent&board=" + douyin, { fetchImpl });
  await empty.controller.loadCategory();
  assert.equal(empty.heading.textContent, "Douyin");
  assert.equal(empty.list.querySelectorAll("article").length, 0);
  assert.match(empty.list.textContent, /No items/);
  assert.equal(empty.retryArea.querySelector("button").textContent, "Retry");
  assert.match(empty.retryArea.querySelector("a").getAttribute("href"), /snapshot\/ent\?/);
  empty.platformRow.children[1].dispatch("click");
  assert.equal(empty.heading.textContent, "Bilibili");
  assert.equal(empty.retryArea.children.length, 0);
  assert.equal(empty.loadMore.hidden, false);
  assert.equal(empty.list.querySelectorAll("article").length, 12);
});

test("late responses and errors cannot overwrite a newer category even if the transport ignores abort", async () => {
  for (const settle of ["resolve", "reject"]) {
    let pending;
    const { controller, list, heading, platformRow, search, urls } = mount("", {
      fetchImpl: url => url.includes("/news?")
        ? new Promise((resolve, reject) => { pending = { resolve, reject }; })
        : Promise.resolve(response(board(douyin), board(bilibili))),
    });
    await controller.loadCategory();
    const obsolete = controller.setCategory("news");
    assert.equal(heading.textContent, "Boards");
    assert.equal(platformRow.children.length, 0);
    assert.equal(list.children.length, 0);
    assert.equal(search.disabled, true);
    await controller.setCategory("ent");
    pending[settle](settle === "resolve" ? response(board(weibo)) : new Error("offline"));
    await obsolete;
    assert.equal(heading.textContent, "Douyin");
    assert.equal(search.disabled, false);
    assert.equal(list.querySelectorAll("article").length, 12);
    assert.equal(urls.at(-1).url, "/boards?category=ent&board=" + douyin);
  }
});

test("local favorites keep their board and source links offline, and switching categories exits saved mode", async () => {
  const shares = [];
  let offline = false;
  const { controller, list, heading, search, favoritesButton, status, retryArea } = mount("", {
    fetchImpl: async () => {
      if (offline) throw new Error("network offline");
      return response(board(douyin));
    },
    navigatorImpl: { share: async value => { shares.push(value); } },
  });
  await controller.loadCategory();
  controller.setQuery("Music");
  list.querySelector(".board-save").dispatch("click");
  offline = true;
  await controller.setCategory("news");
  favoritesButton.dispatch("click");
  const card = list.querySelector("article");
  assert.ok(card);
  assert.match(card.querySelector(".board-meta").textContent, /Douyin/);
  assert.equal(search.disabled, true);
  assert.equal(retryArea.children.length, 0);
  assert.match(status.textContent, /1 saved item/);
  card.querySelector(".board-share").dispatch("click");
  assert.deepEqual(shares, [{ title: "Douyin item 2", url: "https://example.org/" + douyin + "/2" }]);
  offline = false;
  await controller.setCategory("ent");
  assert.equal(heading.textContent, "Douyin");
  assert.equal(favoritesButton.getAttribute("aria-pressed"), "false");
  assert.equal(search.disabled, false);
  assert.equal(list.querySelectorAll(".board-save")[1].getAttribute("aria-pressed"), "true");
});

test("publisher homepages are labelled and saving one headline does not save its neighbours", async () => {
  const source = board("3QeLX0Ge7k", 3);
  source.items[0].url = source.items[1].url = "https://www.cyzone.cn";
  source.items[2].url = "https://www.cyzone.cn/?id=3";
  const { controller, list } = mount("?board=" + source.hashid, { fetchImpl: async () => response(source) });
  await controller.loadCategory();
  list.querySelector(".board-save").dispatch("click");
  assert.deepEqual(list.querySelectorAll(".board-save").map(b => b.getAttribute("aria-pressed")), ["true", "false", "false"]);
  assert.deepEqual(list.querySelectorAll(".board-meta").map(m => m.textContent.includes("Source homepage")), [true, true, false]);
});

test("favorites retain the original board and rank after filtering, reloading and a new capture", async () => {
  let saved;
  const storage = { getItem: () => saved ?? null, setItem: (_, value) => { saved = value; } };
  const original = board(douyin);
  original.items[1].platform = "Video publisher";
  const first = mount("", { storage, fetchImpl: async () => response(original) });
  await first.controller.loadCategory();
  first.controller.setQuery("Music");
  first.list.querySelector(".board-save").dispatch("click");

  const latest = board(douyin);
  latest.source_fetched_at = "2026-12-15T14:00:09Z";
  latest.items = [original.items[1]];
  const reopened = mount("", { storage, fetchImpl: async () => response(latest) });
  await reopened.controller.loadCategory();
  assert.equal(reopened.list.querySelector(".board-rank").textContent, "#1");
  reopened.favoritesButton.dispatch("click");
  const card = reopened.list.querySelector("article");
  assert.match(card.querySelector(".board-saved-note").textContent, /Douyin · #2 at capture/);
  assert.match(card.querySelector(".board-meta").textContent, /Video publisher.*Dec 14/);
  assert.doesNotMatch(card.textContent, /#1 at capture|Dec 15,/);

  const old = JSON.parse(saved);
  delete old[0].snapshot.rank;
  delete old[0].snapshot.boardLabel;
  saved = JSON.stringify(old);
  const legacy = mount("", { storage });
  await legacy.controller.loadCategory();
  legacy.favoritesButton.dispatch("click");
  assert.ok(legacy.list.querySelector("article"));
  assert.doesNotMatch(legacy.list.textContent, /#\d+ at capture/);
});

test("mobile picker switches within and across categories and follows saved view", async () => {
  const { controller, picker, heading, requests, urls } = mount();
  await controller.loadCategory();
  assert.equal(picker.value, "ent:" + douyin);
  assert.equal(new Set(picker.querySelectorAll("option").filter(option => option.value).map(option => option.value.split(":")[1])).size, manifest.boards.length);
  controller.setQuery("missing");
  picker.value = "ent:" + bilibili;
  picker.dispatch("change");
  assert.equal(heading.textContent, label(bilibili));
  assert.equal(controller.state.query, "");
  assert.equal(requests.length, 1);
  controller.toggleFavoritesOnly();
  assert.equal(picker.hidden, true);
  controller.toggleFavoritesOnly();
  assert.equal(picker.hidden, false);
  picker.value = "news:" + weibo;
  picker.dispatch("change");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(heading.textContent, label(weibo));
  assert.equal(urls.at(-1).url, "/boards?category=news&board=" + weibo);
});

test("shared board times leave freshness warnings and original publishers visible", async () => {
  const sample = board(douyin);
  sample.stale = false;
  sample.degraded = false;
  const { controller, meta, list } = mount("", { fetchImpl: async () => response(sample) });
  await controller.loadCategory();
  assert.match(meta.textContent, /Dec 14.*Fresh/);
  assert.equal(list.querySelector(".board-freshness"), null);
  sample.stale = true;
  await controller.loadCategory();
  assert.match(meta.textContent, /Stale/);
  assert.equal(list.querySelector(".board-freshness").textContent, "Stale");
});
