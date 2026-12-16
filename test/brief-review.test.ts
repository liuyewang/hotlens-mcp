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
