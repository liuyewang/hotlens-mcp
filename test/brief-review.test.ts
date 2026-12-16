import test from "node:test";
import assert from "node:assert/strict";
import { reviewAmounts, reviewZhihu } from "../src/brief/review.js";

test("Zhihu review checks each independently quoted English field and does not change readings", () => {
  const issue = {rank: 12, title: "嫌犯被指伪造数据，如何评价？",
    title_en: "Suspect fabricated data", gloss: "The question asks about an alleged fabrication."};
  const rows = [
    issue,
    {...issue, rank: 13, title_en: "Alleged fabrication", gloss: "The suspect fabricated data."},
    {...issue, rank: 14, title_en: "Alleged fabrication"},
    {...issue, rank: 15, title: "顾客被告知套餐有年龄限制，合理吗?", gloss: "Age limits apply."},
    {...issue, rank: 16, title: "学校公布新规则", gloss: "New rules."},
    {...issue, rank: 17, title_en: "Why is the study under scrutiny?", correction: {date:"2026-12-16", note:"Reviewed."}},
  ];
  const snapshot = JSON.stringify(rows);
  assert.deepEqual(reviewZhihu(rows), {question:[13,15], attribution:[12,13]});
  assert.equal(JSON.stringify(rows), snapshot);
});

test("amount review flags copied currency in either English field once per ranking", async () => {
  const rows = [
    {rank:1, title_en:"14万元 e-bike mod", gloss:"The work cost 14 万元."},
    {rank:2, title_en:"A price change", gloss:"New fee of ３０元."},
    {rank:3, title_en:"A $100 million deal", gloss:"The quote says 100 million yuan."},
    {rank:4, title_en:"How to read 万物", gloss:"The creator asks for 5000万 likes."},
    {rank:5, title_en:"US$1.5 亿美元", gloss:"An estimate."},
  ].map(row => ({ ...row, title: "价格" }));
  const original = structuredClone(rows);
  assert.deepEqual(reviewAmounts(rows), [1, 2, 5]);
  assert.deepEqual(rows, original);
});

test("Weibo media review flags unsupported formats without flagging reputation or named platforms", async () => {
  const { reviewWeiboMedia } = await import("../src/brief/review.js");
  const rows = [
    ["白鹿反戴皇冠", "A photo of Bai Lu", "A viral clip."],
    ["雪中的霍格沃茨", "Hogwarts in the snow", "A wintry Hogwarts image is trending."],
    ["电影首映", "Premiere", "Footage from the venue."],
    ["小罗伯特唐尼口碑", "Reputation", "Discussion of his public image."],
    ["B站被约谈", "Bilibili", "Video platform Bilibili was called in."],
    ["谢娜删除AI图", "AI image removed", ""],
    ["查看监控", "Surveillance footage", ""],
    ["月壤全家福", "A family photo of lunar soil samples", ""],
    ["婚纱照", "Wedding photos", ""],
    ["直播片段", "A clip from a stream", ""],
    ["视频画面", "Video footage", ""],
  ].map(([title,title_en,gloss], i) => ({rank:i+1,title,title_en,gloss}));
  assert.deepEqual(reviewWeiboMedia(rows), [1,2,3]);
});

test("amount review catches reversed balances and added currencies for editorial checks", async () => {
  const cases = [
    ["卡里还有九百块", "900 yuan was gone", "A card balance."],
    ["账户还剩900元", "Account balance", "900 yuan was missing."],
    ["整车改装14万", "A 140,000-yuan motorbike", ""],
    ["未退20万彩礼", "A dispute", "A 200,000 yuan payment."],
    ["整车改装14万元", "Modifications cost 140,000 yuan", ""],
    ["卡里还有九百块", "900 yuan left on the card", ""],
    ["袁姗姗借钱", "Yuan Shanshan lent money twice", ""],
    ["点赞5000万", "50 million likes", ""],
  ];
  const rows = cases.map(([title, title_en, gloss], i) => ({rank:i+1, title, title_en, gloss}));
  assert.deepEqual(reviewAmounts(rows), [1, 2, 3, 4]);
});

test("flag missing verified English names without changing text or matching ordinary phrases", async () => {
  const { reviewNames } = await import("../src/brief/review.js");
  const rows = [
    { rank: 1, title: "甲亢哥被深圳全景震撼到词穷", title_en: "Hyperthyroid guy", gloss: "A skyline" },
    { rank: 2, title: "《无限大》游戏内容介绍", title_en: "Infinity gameplay", gloss: "" },
    { rank: 3, title: "#甲亢哥 #许昕", title_en: "Xu Xin takes on IShowSpeed", gloss: "" },
    { rank: 4, title: "潜力无限大", title_en: "Infinite potential", gloss: "" },
    { rank: 5, title: "《无限大》游戏内容介绍", title_en: "Ananta gameplay", gloss: "" },
    { rank: 6, title: "甲亢哥", title_en: "Jiakang Ge", gloss: "IShowSpeed" },
    { rank: 7, title: "甲亢哥", title_en: "IShowSpeed", gloss: "A hyperthyroid guy" },
  ];
  const before = structuredClone(rows);
  assert.deepEqual(reviewNames(rows), [1, 2, 6, 7]);
  assert.deepEqual(rows, before);
});

test("check Genshin's Anastasya and distinguish the trailer from the teaser", async () => {
  const { reviewNames } = await import("../src/brief/review.js");
  const teaser = "《原神》安娜丝塔夏角色PV——「一夜安眠」";
  const trailer = "《原神》角色预告-「安娜丝塔夏：破晓」";
  const rows = [
    [teaser, "Anastasia: A Night of Peaceful Sleep"],
    [trailer, "Anastasya: Daybreak"],
    [teaser, "Anastasya: A Night of Peaceful Slumber"],
    [trailer, "Anastasya: Dawnbreak"],
    ["安娜丝塔夏谈破晓", "Anastasia on Daybreak"],
    ["《原神》安娜丝塔夏", "Anastasya", "Anastasia appears"],
    [teaser, "Anastasya: Dawnbreak"],
    ["《原神》安娜丝塔夏", "Anastasya"],
  ].map(([title, title_en, gloss = ""], i) => ({ rank: i + 1, title, title_en, gloss }));
  assert.deepEqual(reviewNames(rows), [1, 2, 6, 7]);
});

test("review Weibo price claims even when only one English field omits attribution", () => {
  const rows = [
    ["红果免广告月费30元", "Hongguo costs 30 yuan per month", "The headline quotes a fee."],
    ["新国标充电宝卖到４００元", "Weibo topic cites 400 yuan", "These power banks sell for 400 yuan."],
    ["红果免广告月费30元", "Weibo topic quotes 30 yuan a month", "The topic gives no plan details."],
    ["充电宝卖到400元", "A search term mentions power banks", "The headline cites 400 yuan."],
    ["预算30元", "A 30 yuan budget", "A shopping question."],
    ["新国标充电宝卖到400元", "Power banks sell for 400 yuan", "The latest Weibo topic."],
  ].map(([title, title_en, gloss], index) => ({rank: index + 1, title, title_en, gloss}));
  assert.deepEqual(reviewAmounts(rows, "weibo"), [1, 2, 6]);
  assert.deepEqual(reviewAmounts(rows, "zhihu"), []);
});

test("Fate Trigger stays searchable by its published English name even when the gloss is correct", async () => {
  const { reviewNames } = await import("../src/brief/review.js");
  const title = "《命运扳机》12月11日「双生测试」PV";
  assert.deepEqual(reviewNames([
    { rank: 5, title, title_en: "Destiny Trigger trailer", gloss: "Fate Trigger" },
    { rank: 6, title, title_en: "Fate Trigger trailer", gloss: "Destiny Trigger" },
    { rank: 7, title, title_en: "Fate Trigger trailer", gloss: "Two modes" },
    { rank: 8, title: "命运的扳机", title_en: "Trigger of destiny", gloss: "" },
  ]), [5, 6]);
});
