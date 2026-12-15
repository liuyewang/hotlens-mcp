import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildBoardsManifest } from "../scripts/lib/boards-manifest.mjs";

const readJson = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));

const registry = readJson("registry/boards.json");
const meta = readJson("scripts/boards-meta.json");

const BOARD_KEYS = ["hashid", "label", "name", "domain", "categories", "display_kind", "ranked"];
const CATEGORY_KEYS = ["id", "label"];

test("manifest exposes the 34 curated boards with public-only fields", () => {
  const manifest = buildBoardsManifest(registry, meta);

  assert.equal(manifest.schema_version, 1);
  assert.equal(manifest.boards.length, registry.boards.length);
  assert.equal(new Set(manifest.boards.map((board) => board.hashid)).size, 34);
  assert.equal(manifest.categories.length, 9);

  for (const board of manifest.boards) {
    assert.deepEqual(Object.keys(board), BOARD_KEYS);
    const source = registry.boards.find((entry) => entry.hashid === board.hashid);
    assert.ok(source, `registry entry for ${board.hashid}`);
    assert.equal(board.name, source.name);
    assert.equal(board.domain, source.domain);
    assert.deepEqual(board.categories, source.categories);
    assert.equal(board.label, meta.boards[board.hashid]);
    const presentation = meta.presentation[board.hashid];
    assert.ok(presentation, `presentation for ${board.hashid}`);
    assert.equal(board.display_kind, presentation.display_kind);
    assert.equal(board.ranked, presentation.ranked);
  }

  for (const category of manifest.categories) {
    assert.deepEqual(Object.keys(category), CATEGORY_KEYS);
    assert.equal(category.label, meta.verticals[category.id]);
  }

  assert.equal(manifest.boards.find((board) => board.hashid === "L4MdA5ldxD").display_kind, "social");
  assert.equal(manifest.boards.find((board) => board.hashid === "WxPub00001").ranked, false);

  assert.doesNotMatch(JSON.stringify(manifest), /tophub|rebang|fresh_after|min_items|wait_for|snapshot:/i);
});

test("rejects boards missing presentation metadata", () => {
  assert.throws(
    () => buildBoardsManifest(registry, { ...meta, presentation: {} }),
    /missing presentation/i
  );
});

test("rejects stale presentation entries that point at removed boards", () => {
  const staleMeta = {
    ...meta,
    presentation: { ...meta.presentation, "zzzzzzzzzz": { display_kind: "news", ranked: true } },
  };
  assert.throws(() => buildBoardsManifest(registry, staleMeta), /stale presentation/i);
});

test("rejects duplicate board hashids", () => {
  const duplicateRegistry = { boards: [...registry.boards, registry.boards[0]] };
  assert.throws(() => buildBoardsManifest(duplicateRegistry, meta), /duplicate board/i);
});

test("rejects invalid presentation kind or non-boolean ranked", () => {
  const badKind = {
    ...meta,
    presentation: { ...meta.presentation, "KqndgxeLl9": { display_kind: "portal", ranked: true } },
  };
  assert.throws(() => buildBoardsManifest(registry, badKind), /invalid presentation/i);

  const badRanked = {
    ...meta,
    presentation: { ...meta.presentation, "KqndgxeLl9": { display_kind: "news", ranked: "yes" } },
  };
  assert.throws(() => buildBoardsManifest(registry, badRanked), /invalid presentation/i);
});

test("board and vertical labels contain no Han characters; registry names stay original", () => {
  const manifest = buildBoardsManifest(registry, meta);
  const han = /[㐀-鿿豈-﫿]/u;

  for (const board of manifest.boards) {
    // 公开 label 零 Han：英文 UI 不渲染任何中文字符；注册表原始 name 由既有契约锁定不变。
    assert.doesNotMatch(board.label, han, `label ${board.hashid} must contain no Han characters`);
  }
  for (const category of manifest.categories) {
    assert.doesNotMatch(category.label, han, `vertical label ${category.id} must be English`);
  }
});

test("platform chip labels are unique within each category (accessible name)", () => {
  const manifest = buildBoardsManifest(registry, meta);
  for (const category of manifest.categories) {
    const labels = manifest.boards
      .filter((board) => board.categories.includes(category.id))
      .map((board) => board.label);
    assert.equal(
      new Set(labels).size,
      labels.length,
      `duplicate chip label in ${category.id}: ${labels.join(" | ")}`,
    );
  }
});

test("rejects two boards in the same category sharing one public label", () => {
  const dupMeta = {
    ...meta,
    boards: { ...meta.boards, "Q1Vd5Ko85R": "36Kr", "qndgNRZvLl": "36Kr" },
  };
  assert.throws(() => buildBoardsManifest(registry, dupMeta), /duplicate label/i);
});
