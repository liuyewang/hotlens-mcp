import assert from "node:assert/strict";
import test from "node:test";
import { briefBoard } from "../src/brief/enrich.js";

test("headline-only English separates unrelated topics and preserves explicit reactions", async t => {
  const titles = ["G20", "新国标充电宝卖到400元", "调价引发争议", "冷🥶", "记录", "另一条", "来源", "相似度爆表，你没觉得呢"];
  const replies = [
    ["G20 summit", "The G20 summit is trending, apparently tied to discussion of Japan's leader at the event."],
    ["Power banks priced at 400 yuan", "The headline gives a price of 400 yuan, sparking debate over cost."],
    ["Price change sparks debate", "The price changed, sparking debate."],
    ["Cold 🥶", "The post says it is cold, likely with a winter photo."],
    ["Record", "A first answer."], ["Other", 42], ["Source", "The source."],
    ["A striking resemblance", "The post points out a resemblance, likely a dog and its owner."],
  ];
  const items: unknown[] = replies.map(([en, gloss], i) => ({ i: i + 1, en, gloss }));
  items.push({ i: 5, en: "Different", gloss: "A conflicting answer." }, null);
  let prompt = "";
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    prompt = JSON.parse(String(init.body)).messages[0].content;
    return Response.json({ choices: [{ message: { content: JSON.stringify({ items: items.reverse() }) } }] });
  });
  const board = await briefBoard("weibo", "Weibo", titles.map((title, i) => ({
    rank: i + 1, title, platform: "weibo", url: "https://example.com/" + i, fetched_at: "2026-12-16T00:00:00Z",
  })), "2026-12-16", { apiKey: "mock", model: "mock", baseUrl: "https://example.invalid" });
  assert.doesNotMatch(prompt, /why it would be trending/);
  assert.match(prompt, /independent/i);
  assert.equal(board.missing, 2);
  assert.deepEqual(board.items.map(x => x.rank), [1, 2, 3, 4, 7, 8]);
  assert.equal(board.items[0].title_en, "G20");
  assert.doesNotMatch(board.items[0].gloss, /Japan|summit/);
  assert.equal(board.items[1].gloss, "The headline gives a price of 400 yuan.");
  assert.equal(board.items[2].gloss, "The price changed, sparking debate.");
  assert.equal(board.items[3].gloss, "The post says it is cold.");
  assert.equal(board.items[5].gloss, "The post points out a resemblance.");
});

test("an excerpt can explain a label and a later sentence survives the tail filter", async t => {
  const items = [
    { i: 1, en: "G20 agenda", gloss: "The post lists the summit agenda." },
    { i: 2, en: "A change", gloss: "The rules changed, sparking debate. The author asks for examples." },
    { i: 3, en: "Price increase", gloss: "Prices rose again, sparking debate." },
  ];
  t.mock.method(globalThis, "fetch", async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ items }) } }],
  }));
  const rows = ["G20", "改变", "涨价"].map((title, index) => ({
    title, summary: ["峰会议程", "", "引发热议"][index], platform: "weibo", rank: index + 1,
    url: "https://example.com/" + index, fetched_at: "2026-12-16T00:00:00Z",
  }));
  const board = await briefBoard("weibo", "Weibo", rows, "2026-12-16", { apiKey: "mock", model: "mock", baseUrl: "https://example.invalid" });
  assert.deepEqual(board.items.map(x => [x.title_en, x.gloss]), items.map(x => [x.en, x.gloss]));
});

test("only unambiguous row IDs map to a source, even inside a fenced array", async t => {
  let content: unknown;
  t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [{ message: { content } }] }));
  const read = () => briefBoard("weibo", "Weibo", [{
    platform: "weibo", title: "原题", rank: 7, url: "https://example.com", fetched_at: "2026-12-16T00:00:00Z",
  }], "2026-12-16", { apiKey: "mock", model: "mock", baseUrl: "https://example.invalid" });
  const row = { i: "1", en: "Title", gloss: "Context." };
  content = "```JSON\n" + JSON.stringify([row]) + "\n```";
  assert.equal((await read()).items[0].rank, 7);
  for (const i of [undefined, null, true, 0, 1.1, 7, "01", "1.0", "1e0", " 1 ", "+1"]) {
    content = JSON.stringify([{ ...row, i }]);
    await assert.rejects(read(), { code: "BRIEF_NO_USABLE_ROWS" });
  }
  for (content of [{ items: [row] }, '{"items":{}}']) {
    await assert.rejects(read(), { code: "BRIEF_INVALID_SHAPE" });
  }
});

test("an unusable model response cannot publish an empty board", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({
    choices: [{ message: { content: '{"items":[null,{"i":1,"en":"Title","gloss":""}]}' } }],
  }));
  await assert.rejects(briefBoard("weibo", "Weibo", [{
    platform: "weibo", title: "原题", rank: 1, url: "https://example.com", fetched_at: "2026-12-16T00:00:00Z",
  }], "2026-12-16", { apiKey: "mock", model: "mock", baseUrl: "https://example.invalid" }), /no usable/i);
});

test("unqualified reports stay attributed in independently quoted headlines and glosses", async t => {
  const cases = [
    ["山东艺考被曝多名考生睫毛被剪掉，具体是什么情况？", "Candidates had their eyelashes cut, sparking fairness debate", "Candidates had their eyelashes cut."],
    ["网传节目确认嘉宾", "Show confirms guests", "A rumor lists the guests."],
    ["公司被曝裁员", "Company reportedly cuts jobs", "Workers say jobs were cut."],
    ["考试被曝调整规则", "Zhihu asks about reports of new rules", "The question asks whether this goes too far."],
    ["网传消息不实", "Company denies rumors", "The claim is false."],
    ["调整规则，网传原因是什么？", "Rules change", "The rules changed."],
  ];
  const items = cases.map(([, en, gloss], i) => ({ i: i + 1, en, gloss }));
  t.mock.method(globalThis, "fetch", async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ items }) } }],
  }));
  const board = await briefBoard("zhihu", "Zhihu", cases.map(([title], i) => ({
    title, platform: "zhihu", rank: i + 1, url: "https://example.com/" + i, fetched_at: "2026-12-16T00:00:00Z",
  })), "2026-12-16", { apiKey: "mock", model: "mock", baseUrl: "https://example.invalid" });
  assert.deepEqual(board.items.map(x => [x.title_en, x.gloss]), [
    ["Reported: Candidates had their eyelashes cut", "Reported: Candidates had their eyelashes cut."],
    ["Online rumor: Show confirms guests", cases[1][2]],
    ...cases.slice(2).map(row => row.slice(1)),
  ]);
});

test("Douyin video ranks and hot searches have distinct prompt and citation labels", async t => {
  let prompt = "";
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    prompt = JSON.parse(String(init.body)).messages[1].content;
    const items = [{ i: 1, en: "Example", gloss: "Example." }];
    return Response.json({ choices: [{ message: { content: JSON.stringify({ items }) } }] });
  });
  for (const [paths, expected] of [
    [["video/7714363336838638763"], "Douyin Video Rankings"],
    [["hot/2775989"], "Douyin Hot Search"],
    [["hot/1", "video/2"], "Douyin"],
    [["other/1"], "Douyin"],
  ] as const) {
    const board = await briefBoard("douyin", "Douyin Hot Search", paths.map((path, i) => ({
      rank: i + 1, title: "示例", platform: "douyin", url: "https://www.douyin.com/" + path,
      fetched_at: "2026-12-16T00:00:00Z",
    })), "2026-12-16", { apiKey: "mock", model: "mock", baseUrl: "https://example.invalid" });
    assert.equal(board.platform_en, expected);
    assert.equal(prompt.split("\n")[0], "Board: " + expected);
  }
});

test("repeat captures reuse only complete readings of the same source and model input", async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)).messages[1].content);
    const items = [1, 2].map(i => ({ i, en: "Reading " + calls.length, gloss: "Context." }));
    return Response.json({ choices: [{ message: { content: JSON.stringify({ items }) } }] });
  });
  const config = { apiKey: "mock", model: "mock", baseUrl: "https://example.invalid" };
  const stamp = "2025-12-10T14:00:27.021Z";
  const rows = [1, 2].map(rank => ({
    rank, title: "示例", url: "https://example.org/" + rank, heat: "20", summary: "摘要",
    platform: "bilibili" as const, fetched_at: stamp, source_fetched_at: stamp,
  }));
  const first = await briefBoard("bilibili", "Bilibili", rows, "2025-12-11", config);
  const next = (items = rows, prev = first, model = config) =>
    briefBoard("bilibili", "Bilibili", items, "2025-12-12", model, prev);
  const edited = structuredClone(first);
  edited.items[0].correction = { date: first.date, note: "Updated wording." };
  const later = await next(rows, edited);
  assert.deepEqual(later.items, first.items);
  assert.ok(edited.items[0].correction);
  const reused = await next();
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes(stamp));
  assert.deepEqual(reused.items, first.items);
  assert.equal(reused.date, "2025-12-12");
  assert.equal(reused.generated_at, first.generated_at);
  for (const change of [{ rank: 4 }, { title: "另一条" }, { url: "https://example.org/4" },
    { summary: "新摘要" }, { heat: "21" }, { source_fetched_at: "2025-12-10T14:01:00Z" }]) {
    const n = calls.length;
    await next([rows[0], { ...rows[1], ...change }]);
    assert.equal(calls.length, n + 1);
  }
  const n = calls.length;
  await next(rows, { ...first, missing: 1 });
  await next(rows, { ...first, items: first.items.slice(1) });
  await next(rows, { ...first, input_hash: undefined });
  await next(rows, { ...first, items: first.items.map(x => ({ ...x, gloss: "" })) });
  await next(rows, first, { ...config, model: "other" });
  await next(rows, first, { ...config, baseUrl: "https://other.invalid" });
  assert.equal(calls.length, n + 6);
  const unknown = rows.map(row => ({ ...row, source_fetched_at: "" }));
  const noStamp = await next(unknown);
  await next(unknown, noStamp);
  assert.equal(calls.length, n + 8);
});

test("Zhihu asks for the actual question, separate from any premise", async t => {
  const prompts: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    prompts.push(JSON.parse(String(init.body)).messages[0].content);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ items: [
      { i: 1, en: "Can a parents’ committee spend class funds on gifts?", gloss: "The post says the school stopped the plan." },
      { i: 2, en: "An update", gloss: "A headline without a question." },
    ] }) } }] });
  });
  for (const platform of ["zhihu", "weibo"] as const) {
    const rows = ["家委会有权动用班费送礼吗？", "一则更新"].map((title, i) => ({
      platform, rank: i + 1, title, url: "https://example.org/" + i, fetched_at: "2026-12-16T00:00:00Z",
    }));
    const result = await briefBoard(platform, platform, rows, "2026-12-16",
      { apiKey: "mock", model: "mock", baseUrl: "https://example.invalid" });
    assert.equal(result.items.length, 2);
    assert.match(result.items[0].title_en, /funds on gifts\?$/);
    assert.equal(result.items[1].title_en, "An update");
  }
  assert.match(prompts[0], /preserve the actual question/i);
  assert.doesNotMatch(prompts[1], /Zhihu/);
});

test("standalone 曝 and copied Chinese quantities retain evidence when quoted separately", async t => {
  const rows = [
    ["曝手机系列销量", "累计销量超过 900 万台", "Phone sales exceed 900 million units", "The chart claims sales of over 900 million units."],
    ["曝光时间越长越好吗", "", "Is a longer exposure better?", "A photography question."],
    ["曝公司搬迁消息不实", "", "Company denies move", "The company rejects the rumor."],
    ["曝节目阵容", "", "Unconfirmed show lineup", "A purported guest list is circulating."],
    ["销量超过 900 万台", "", "Over 9 million units sold", "Sales passed 9 million units."],
    ["售出900万台，总产量9亿台", "", "Production reaches 900 million units", "Sales reached 9 million units."],
    ["产量900万吨", "", "Factory expansion", "The post mentions 900 million units."],
    ["销量达 1.5 亿台", "", "Sales hit 1.5 billion units", "Sales hit 150 million units."],
    ["销量达 900 万台", "", "Revenue reaches $900 million", "A target of 1,900 million units."],
  ];
  const items = rows.map(([, , en, gloss], i) => ({ i: i + 1, en, gloss }));
  t.mock.method(globalThis, "fetch", async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ items }) } }],
  }));
  const result = await briefBoard("weibo", "Weibo", rows.map(([title, summary], i) => ({
    title, summary, platform: "weibo", rank: i + 1, url: "https://example.org/" + i, fetched_at: "2026-12-16T00:00:00Z",
  })), "2026-12-16", { apiKey: "mock", model: "mock", baseUrl: "https://example.invalid" });
  const expected = rows.map(row => row.slice(2));
  expected[0] = ["Reported: Phone sales exceed 9 million units", "The chart claims sales of over 9 million units."];
  expected[7][0] = "Sales hit 150 million units";
  assert.deepEqual(result.items.map(x => [x.title_en, x.gloss]), expected);
});

test("video briefs distinguish captions from footage and Bilibili 三连 from sharing", async t => {
  const requests: string[][] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)).messages.map((m: {content:string}) => m.content));
    const items = [1, 2, 3, 4].map(i => ({ i, en: "Example", gloss: i === 4 ? "Viewers like and share." : "The creator asks viewers to like and share." }));
    return Response.json({ choices: [{ message: { content: JSON.stringify({ items }) } }] });
  });
  const config = { apiKey: "fixture", model: "fixture", baseUrl: "https://example.invalid" };
  const stamp = "2025-12-13T14:00:00Z";
  const row = { rank: 1, title: "示例", summary: "喜欢请来个三连啊 谢谢啦！", fetched_at: stamp,
    platform: "bilibili", url: "https://www.bilibili.com/video/av1/" };
  const board = await briefBoard("bilibili", "Bilibili", [row,
    { ...row, rank: 2, summary: "点赞分享，三连支持" },
    { ...row, rank: 3, summary: "比赛三连胜" },
    { ...row, rank: 4 }], "2025-12-14", config);
  assert.match(board.items[0].gloss, /like.*coin.*favorite/i);
  assert.doesNotMatch(board.items[0].gloss, /share/i);
  assert.match(board.items[1].gloss, /like and share/);
  assert.match(board.items[2].gloss, /like and share/);
  assert.equal(board.items[3].gloss, "Viewers like and share.");
  assert.match(requests[0][0], /三连/);
  const video = { ...row, platform: "douyin", summary: "CreatorName", url: "https://www.douyin.com/video/123" };
  await briefBoard("douyin", "Douyin", [video], "2025-12-14", config);
  assert.doesNotMatch(requests[1][1], /CreatorName/);
  assert.match(requests[1][0], /caption/i);
  await briefBoard("douyin", "Douyin", [{ ...video, url: "https://www.douyin.com/hot/123" }], "2025-12-14", config);
  assert.match(requests[2][1], /CreatorName/);
  assert.doesNotMatch(requests[2][0], /三连/);
});

test("a Weibo search about a death or buyer regret remains a search when its English fields are quoted separately", async t => {
  const cases = [
    ["甲去世", "A has died", "A has died, prompting tributes."],
    ["公司收到死亡相关通报", "Company receives death reports", "The product caused deaths."],
    ["遇难者身份", "Weibo search about victims", "The search term gives no names."],
    ["乙去世消息不实", "B denies death rumor", "The search term denies the rumor."],
    ["儿童死亡率下降", "Child mortality declines", "A rate fell."],
    ["游戏死亡次数", "Deaths in a game", "Players compare scores."],
    ["死亡搁浅", "Death Stranding", "A game title."],
    ["问界新M7老车主悔买早了", "AITO M7 owners regret buying too early", "Owners regret their purchase."],
    ["买早了还是买晚了", "Was it too early or too late to buy?", "The headline asks about timing."],
    ["车主否认后悔买车", "Owner denies regretting a car purchase", "An owner has no regrets."],
  ];
  const items = cases.map(([, en, gloss], i) => ({ i: i + 1, en, gloss }));
  t.mock.method(globalThis, "fetch", async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ items }) } }],
  }));
  const run = (platform: string) => briefBoard(platform, platform, cases.map(([title], i) => ({
    title, platform, rank: i + 1, url: "https://example.com/" + i, fetched_at: "2026-12-16T00:00:00Z",
  })), "2026-12-16", { apiKey: "mock", model: "mock", baseUrl: "https://example.invalid" });
  const { items: rows } = await run("weibo");
  for (const row of [rows[0], rows[1], rows[7], rows[9]]) {
    assert.match(row.title_en, /^Weibo search term/);
    assert.match(row.gloss, /does not verify/);
    assert.doesNotMatch(row.gloss, /tributes|caused/);
  }
  assert.equal(rows[3].title_en, "Weibo search term “B denies death rumor”");
  assert.equal(rows[3].gloss, cases[3][2]);
  assert.match(rows[9].title_en, /denies/);
  assert.equal((await run("zhihu")).items[7].title_en, cases[7][1]);
  for (const i of [2, 4, 5, 6, 8]) assert.deepEqual([rows[i].title_en, rows[i].gloss], cases[i].slice(1));
  assert.equal((await run("zhihu")).items[0].title_en, cases[0][1]);
});

test("repeated video titles and tagged show names keep their established English names", async t => {
  const trailer = "《原神》角色预告-「安娜丝塔夏：破晓」";
  const teaser = "《原神》安娜丝塔夏角色PV——「一夜安眠」";
  const cases = [
    [trailer, "Anastasia: Daybreak", "Anastasia appears.", "Genshin Impact character trailer — Anastasya: Dawnbreak", "Anastasya appears."],
    [teaser, "Anastasia", "Anastasia appears.", "Genshin Impact character teaser — Anastasya: A Night of Peaceful Slumber", "Anastasya appears."],
    [trailer + " 二创", "Anastasia", "Anastasia appears.", "Anastasia", "Anastasia appears."],
    ["@沈腾 #现在就出发 #日常", "Filming with Shen Teng", "Tagged with the show 'Now Departing'.", "Filming with Shen Teng", "Tagged with the show 'Natural High'."],
    ["列车现在就出发", "Now Departing", "Train now departing.", "Now Departing", "Train now departing."],
    ["#现在就出发了", "Now Departing", "Train now departing.", "Now Departing", "Train now departing."],
  ];
  const items = cases.map(([, en, gloss], i) => ({ i: i + 1, en, gloss }));
  t.mock.method(globalThis, "fetch", async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ items }) } }],
  }));
  const rows = cases.map(([title], i) => ({ title, rank: i + 1, platform: "bilibili",
    url: "https://www.bilibili.com/video/av" + (i + 1) + "/", fetched_at: "2026-12-17T00:00:00Z" }));
  const result = await briefBoard("bilibili", "Bilibili", rows, "2026-12-17",
    { apiKey: "mock", model: "mock", baseUrl: "https://example.invalid" });
  assert.deepEqual(result.items.map(x => [x.title_en, x.gloss]), cases.map(row => row.slice(3)));
});

test("nickname guidance is scoped to matching boards and never assigns an identity by itself", async t => {
  const instructions: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    instructions.push(JSON.parse(String(init.body)).messages[0].content);
    const items = [{ i: 1, en: "An unidentified person", gloss: "Identity unknown." }];
    return Response.json({ choices: [{ message: { content: JSON.stringify({ items }) } }] });
  });
  for (const title of ["甲亢哥弟弟沉迷中式零食吃不停", "甲亢的症状"]) {
    const row = { title, platform: "weibo", rank: 1, url: "https://s.weibo.com/weibo?q=1", fetched_at: "2026-12-17T00:00:00Z" };
    const result = await briefBoard("weibo", "Weibo", [row], "2026-12-17",
      { apiKey: "mock", model: "mock", baseUrl: "https://example.invalid" });
    assert.equal(result.items[0].title_en, "An unidentified person");
  }
  assert.match(instructions[0], /甲亢哥.*IShowSpeed/);
  assert.doesNotMatch(instructions[1], /IShowSpeed/);
});
