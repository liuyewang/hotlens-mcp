import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

test("a failed same-day archive run leaves the last good snapshot intact", async t => {
  const root = mkdtempSync(join(tmpdir(), "hotlens-retry-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, new Date().toISOString().slice(0, 10) + ".json");
  const saved = JSON.stringify({ platforms: { weibo: [{ title: "original" }] } });
  writeFileSync(file, saved);
  const stub = join(root, "stub.mjs");
  writeFileSync(stub, "globalThis.fetch = async () => Response.json({error:true,msg:'offline'}, {status:503});");
  const cli = fileURLToPath(new URL("../src/archive/cli.ts", import.meta.url));
  await assert.rejects(promisify(execFile)(process.execPath,
    ["--import", import.meta.resolve("tsx"), "--import", stub, cli, "--from-api", "--no-brief"], {
      cwd: root, env: { HOME: root, HOTLENS_ARCHIVE_DIR: root, TZ: "UTC" },
    }), e => e.code === 1 && /captured nothing/.test(e.stderr));
  assert.equal(readFileSync(file, "utf8"), saved);
});

test("same-day source and translation failures cannot replace a complete edition or its raw archive", async t => {
  const root = mkdtempSync(join(tmpdir(), "hotlens-edition-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stub = join(root, "service.mjs");
  writeFileSync(stub, `
    import { appendFileSync } from "node:fs";
    globalThis.fetch = async (url, init) => {
      const mode = process.env.MODE;
      if (init?.method === "PUT") {
        appendFileSync("published", init.body + "\\n");
        return Response.json({success:true});
      }
      if (url.endsWith("/chat/completions")) {
        const prompt = JSON.parse(init.body).messages[1].content;
        const items = [1, 2].map(i => ({i, en:"Headline", gloss:"Context."}));
        if (mode === "initial" && prompt.startsWith("Board: Weibo")) items[0].en = "14万元 e-bike mod clip";
        if (prompt.startsWith("Board: Weibo")) {
          if (mode === "model") throw new Error("offline");
          if (mode === "partial") items.pop();
        }
        return Response.json({choices:[{message:{content:JSON.stringify({items})}}]});
      }
      const items = [1, 2].map(rank => ({rank,title:(mode === "sibling" && rank === 1 ? "recovered" : mode) + rank,url:"https://example.org/" + rank}));
      if (mode === "initial" && url.includes("mproPpoq6O")) items[0].title = "嫌犯被指伪造证据，如何看待？";
      const weibo = url.includes("KqndgxeLl9");
      const status = mode === "source" && weibo ? 503 : 200;
      const flags = {stale: weibo && mode === "stale", degraded: weibo && mode === "degraded"};
      return Response.json({ data: {...flags,source_fetched_at:"2025-12-10T14:00:00Z",items} }, {status});
    };
  `);
  const cli = fileURLToPath(new URL("../src/archive/cli.ts", import.meta.url));
  const run = (MODE, ...args) => promisify(execFile)(process.execPath,
    ["--import", import.meta.resolve("tsx"), "--import", stub, cli, "--from-api", ...args], {
      cwd: root, env: { HOME: root, MODE, TZ: "UTC", HOTLENS_LLM_API_KEY: "fixture",
        HOTLENS_LLM_BASE_URL: "https://mock.invalid", HOTLENS_FREE_BASE: "https://mock.invalid",
        CLOUDFLARE_API_TOKEN: "fixture", CLOUDFLARE_ACCOUNT_ID: "test" },
    });
  // On the first run there is no earlier edition to preserve. Publish the
  // available boards, even when the failed HTTP response contains valid JSON.
  await run("source");
  const day = JSON.parse(readFileSync(join(root, "published"), "utf8"));
  assert.equal(day.boards.length, 3);
  assert.ok(!day.boards.some(b => b.platform === "weibo"));
  const initial = await run("initial");
  assert.match(initial.stderr, /review zhihu.*question=#1 .*attribution=#1$/m);
  assert.match(initial.stderr, /review weibo.*currency=#1$/m);
  assert.match(initial.stderr, /review weibo.*media=#1$/m);
  assert.doesNotMatch(initial.stderr, /伪造证据|example.org|14万元/);
  const snapshot = () => ["published", ".hotlens/archive/" + day.date + ".json",
    ".hotlens/briefs/" + day.date + ".json"].map(file => readFileSync(join(root, file), "utf8"));
  const original = snapshot();
  assert.equal(JSON.parse(original[2]).boards.length, 4);
  for (const mode of ["source", "stale", "degraded", "model", "partial"]) {
    await assert.rejects(run(mode), e => e.code === 1 && /preserving/.test(e.stderr));
    assert.deepEqual(snapshot(), original);
  }
  await run("recovered");
  const [published, raw, brief] = snapshot();
  assert.equal(published.trim().split("\n").length, 3);
  assert.equal(JSON.parse(raw).platforms.weibo[0].title, "recovered1");
  assert.equal(JSON.parse(brief).boards[0].items[0].title, "recovered1");

  const edited = JSON.parse(brief);
  const weibo = edition => edition.boards.find(b => b.platform === "weibo").items;
  const corrected = weibo(edited)[0];
  Object.assign(corrected, { title_en: "Verified", gloss: "Edited context.",
    correction: { date: day.date, note: "Corrected the figure." } });
  writeFileSync(join(root, ".hotlens/briefs", day.date + ".json"), JSON.stringify(edited));
  await run("sibling");
  const stable = snapshot();
  for (const edition of [JSON.parse(stable[2]), JSON.parse(stable[0].trim().split("\n").at(-1))]) {
    assert.deepEqual(weibo(edition)[0], corrected);
    assert.equal(weibo(edition)[1].title, "sibling2");
    assert.equal(edition.boards.flatMap(b => b.items).filter(i => i.correction).length, 1);
  }
  for (const args of [[], ["--no-brief"]]) {
    await assert.rejects(run("moved", ...args), e => e.code === 1 && /preserving/.test(e.stderr));
    assert.deepEqual(snapshot(), stable);
  }
});
