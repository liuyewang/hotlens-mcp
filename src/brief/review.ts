import type { BriefItem } from "./enrich.js";

// Editorial triage only. A question mark can introduce an unsupported premise,
// and a translation can preserve a question without a literal question mark.
const question = /[?？]|\b(?:ask(?:s|ed|ing)?|question(?:s|ed|ing)?|wonders?|whether)\b/i;
const sensitive = /嫌犯|嫌疑人|涉嫌|被控|被指|指控|被告(?!知)|检方|伪造|造假|诈骗|殴打|杀害|性侵|施暴|谋杀/;
const attribution = /\b(?:alleg(?:e[sd]?|edly|ations?)|report(?:s|ed|edly)?|claim(?:s|ed)?|accus(?:e[sd]?|ations?)|unverified|according to|(?:post|question|source) (?:says|describes|asks|cites))\b/i;

export function reviewZhihu(items: Pick<BriefItem, "rank" | "title" | "title_en" | "gloss" | "correction">[]) {
  const review = { question: [] as number[], attribution: [] as number[] };
  for (const row of items) {
    if (/[?？]/.test(row.title) && !question.test(row.title_en + " " + row.gloss)) {
      review.question.push(row.rank);
    }
    // A suspect label alone does not qualify an assertion of guilt.
    if (!row.correction && sensitive.test(row.title) &&
        [row.title_en, row.gloss].some(text => !attribution.test(text))) {
      review.attribution.push(row.rank);
    }
  }
  return review;
}

// An untranslated price may refer to a component or a service. Review the
// wording against the caption instead of guessing what the figure describes.
export function reviewAmounts(items: Pick<BriefItem, "rank" | "title" | "title_en" | "gloss">[], platform?: string) {
  const currency = /\d\s*(?:万亿|万|亿)?\s*(?:人民币|美元|欧元|日元|港元|元)/;
  return items.filter(row => {
    const source = row.title.normalize("NFKC");
    const english = (row.title_en + " " + row.gloss).normalize("NFKC");
    if (currency.test(english)) return true;
    // Readers can quote either field alone. A Weibo search term is not a price list.
    if (platform === "weibo" && currency.test(source) &&
        /卖到|卖出|售价|标价|定价|涨价|降价|价格|月费|年费|收费|订阅费|会员费/.test(source) &&
        [row.title_en, row.gloss].some(field => {
          const text = field.normalize("NFKC");
          return /(?:\d[\d,.]*[ -]*(?:(?:million|billion|trillion)[ -]+)?yuan\b|(?:¥|\bCNY|\bRMB)\s*\d)/i.test(text) &&
            !/\b(?:weibo|headline|topic|search term|reportedly|reported|quoted|according to)\b/i.test(text);
        })) return true;
    if (/(?:卡里|账户|余额|卡上).{0,8}还(?:有|剩)/.test(source) &&
        /\b(?:gone|missing|lost|disappeared|stolen)\b/i.test(english)) return true;
    // The source excerpt may supply the unit. Flag for review, never infer a conversion.
    return /\d\s*(?:个\s*)?[万亿]/.test(source) &&
      !/(?:元|人民币|块钱|¥|RMB|CNY)/i.test(source) &&
      /\d[\d,.]*[ -]+(?:(?:million|billion|trillion)[ -]+)?yuan\b/i.test(english);
  }).map(row => row.rank);
}

// A Weibo search term links to a search page. Check the archived excerpt
// before assuming a translation's photo or video actually exists.
export function reviewWeiboMedia(items: Pick<BriefItem, "rank" | "title" | "title_en" | "gloss">[]) {
  const visual = /视频|片段|画面|监控|录像|影像|照片|合照|自拍|婚纱照|全家福|剧照|图片|截图|配图|AI图|动图/i;
  const media = /\b(?:clips?|photos?|photographs?|footage|videos?(?!\s+(?:platform|game)s?\b)|images?)\b/i;
  return items.filter(row => !visual.test(row.title) && [row.title_en, row.gloss].some(
    text => media.test(text.replace(/\bpublic image\b/gi, ""))
  )).map(row => row.rank);
}

// A standalone headline must identify its subject even when readers skip the
// gloss. Keep these checks advisory: nicknames can refer to someone else.
export function reviewNames(items: Pick<BriefItem, "rank" | "title" | "title_en" | "gloss">[]) {
  return items.filter(({ title, title_en, gloss }) =>
    (title.includes("甲亢哥") && (!/\bIShowSpeed\b/i.test(title_en) ||
      /\bhyperthyroid\s+(?:bro|guy)\b/i.test(title_en + " " + gloss))) ||
    (title.includes("《命运扳机》") && (!/\bFate Trigger\b/i.test(title_en) ||
      /\bDestiny Trigger\b/i.test(title_en + " " + gloss))) ||
    (title.includes("《无限大》") && !/\bANANTA\b/i.test(title_en)) ||
    (title.includes("原神") && title.includes("安娜丝塔夏") && (
      !/\bAnastasya\b/i.test(title_en) || /\bAnastasia\b/i.test(title_en + " " + gloss) ||
      (title.includes("一夜安眠") && !/\bA Night of Peaceful Slumber\b/i.test(title_en)) ||
      (title.includes("安娜丝塔夏：破晓") && !/\bDawnbreak\b/i.test(title_en))
    ))
  ).map(row => row.rank);
}
