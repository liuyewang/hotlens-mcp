import test from "node:test";
import assert from "node:assert/strict";
import { reviewZhihu } from "../src/brief/review.js";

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
  const { reviewAmounts } = await import("../src/brief/review.js");
  const rows = [
    {rank:1, title_en:"14万元 e-bike mod", gloss:"The work cost 14 万元."},
    {rank:2, title_en:"A price change", gloss:"New fee of ３０元."},
    {rank:3, title_en:"A $100 million deal", gloss:"The quote says 100 million yuan."},
    {rank:4, title_en:"How to read 万物", gloss:"The creator asks for 5000万 likes."},
    {rank:5, title_en:"US$1.5 亿美元", gloss:"An estimate."},
  ];
  const original = structuredClone(rows);
  assert.deepEqual(reviewAmounts(rows), [1, 2, 5]);
  assert.deepEqual(rows, original);
});
