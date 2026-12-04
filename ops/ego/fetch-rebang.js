// rebang.today 三个自建榜统一抓取器（ego-browser 版）
//
// 为什么全走浏览器：rebang.today 会在卡片榜和“信息汇总表.xlsx”看板之间切换。
// 同一 URL 不能假定只有一种 DOM：优先按完整表头读取表格目标列；没有目标
// 表格时回退到 article 卡片。拼多多必须匹配“实时热销”全名，避免误读
// “今日热销”。表格未提供的热度、价格、账号信息留空，卡片有则保留。
//
// 一次 task space 里 goto 三次，只付一次浏览器启动成本（约 3 秒），
// 三个页面合计约 25-35 秒。
//
// 输出：$HOTLENS_HOME/rebang/rebang-latest.json（默认 ~/.hotlens）
//   { fetched_at, boards: [{ hashid, name, display, domain, group, items, error? }] }

const HOME = process.env.HOTLENS_HOME ?? `${(await import("node:os")).homedir()}/.hotlens`;
const OUT = `${HOME}/rebang/rebang-latest.json`;

const { readFileSync } = await import("node:fs");
const TARGETS = JSON.parse(readFileSync(`${HOME}/ego/rebang-targets.json`, "utf8"));
const { extractXhsItems, mapXhsItem } = await import(`file://${HOME}/lib/xhs-item.mjs`);
const canonical = (value) => { try { const url = new URL(value); url.hash = ""; return url.href; } catch { return value; } };
const attemptedAt = new Date().toISOString();

/** 小红书：卡片文本形如 "1 00:29 标题 11-28 1405万 19.6万 1115 2.3万"。 */
function hotExtra(text) {
  const m = text.match(/\d{2}-\d{2}\s+([\d.]+万)/) ?? text.match(/([\d.]+万)/);
  return m ? m[1] : "";
}

/** 拼多多：主指标是价格与销量，和 tophub 那边的电商榜口径一致。 */
function priceExtra(text) {
  const price = text.match(/券后\s*¥\s*([\d.]+)/);
  if (!price) return "";
  const sales = text.match(/销量\s*([\d.]+万?\+?)/);
  return sales ? `券后¥${price[1]} · 销量${sales[1]}` : `券后¥${price[1]}`;
}

const task = await taskSpace("rebang three tabs " + Date.now());
const page = task.page("p1");
const boards = [];

for (const t of TARGETS) {
  try {
    await page.goto(t.url, { timeout: 45000 });
    await page.waitForSelector(t.waitFor, { timeout: 40000 });
    await page.waitForFunction((target) => {
      const cardSelector = target.kind === "wechat"
        ? 'article a[href*="mp.weixin.qq.com"]'
        : "article a[data-item-primary-link]";
      if (document.querySelectorAll(cardSelector).length >= 5) return true;
      const norm = (value) => (value || "").replace(/\s+/g, " ").trim();
      const rows = [...document.querySelectorAll("table tr")];
      if (rows.length < 3) return false;
      const headers = [...rows[1].querySelectorAll("td,th")];
      const index = headers.findIndex((cell) => norm(cell.innerText) === target.heading);
      if (index < 0) return false;
      return rows.slice(2).filter((row) => row.querySelectorAll("td,th")[index]?.querySelector('a[data-item-hover-link][href]')).length >= 5;
    }, { heading: t.heading, kind: t.kind }, { timeout: 40000 });

    const raw = await page.evaluate((target) => {
      const norm = (value) => (value || "").replace(/\s+/g, " ").trim();
      const rows = [...document.querySelectorAll("table tr")];
      const headers = [...(rows[1]?.querySelectorAll("td,th") || [])];
      const index = headers.findIndex((cell) => norm(cell.innerText) === target.heading);
      const tableItems = index < 0 ? [] : rows.slice(2).flatMap((row) => {
        const cell = row.querySelectorAll("td,th")[index];
        const link = cell?.querySelector('a[data-item-hover-link][href]');
        if (!link) return [];
        return [{
          title: norm(link.getAttribute("title") || link.textContent),
          url: link.href,
          account: "",
          time: "",
          desc: "",
          text: norm(cell.innerText),
        }];
      });
      if (tableItems.length >= 5) return tableItems;

      const arts = [...document.querySelectorAll("article")];
      if (target.kind === "wechat") {
        return arts
          .filter((a) => a.querySelector('a[href*="mp.weixin.qq.com"]'))
          .map((a) => {
            const link = a.querySelector('a[href*="mp.weixin.qq.com"]');
            const titleEl = a.querySelector("a[data-item-title-link]");
            const descEl = a.querySelector("a.mt-2.hidden");
            const accEl = a.querySelector("span.min-w-0.truncate");
            const timeEl = a.querySelector("span.shrink-0.font-medium");
            return {
              title: norm(titleEl ? (titleEl.getAttribute("title") || titleEl.textContent) : link.textContent),
              url: link.href,
              account: accEl ? accEl.textContent.trim() : "",
              time: timeEl ? timeEl.textContent.trim() : "",
              desc: descEl ? descEl.textContent.trim().replace(/\s+/g, " ").slice(0, 140) : "",
              text: "",
            };
          });
      }
      return arts
        .filter((a) => a.querySelector("a[data-item-primary-link]"))
        .map((a) => {
          const primary = a.querySelector("a[data-item-primary-link]");
          const titleEl = a.querySelector("a[data-item-title-link]") || a.querySelector('a[aria-label^="打开图片："]');
          const rawTitle = titleEl
            ? (titleEl.getAttribute("aria-label") || titleEl.textContent).replace("打开图片：", "")
            : primary.textContent;
          return {
            title: rawTitle.trim(),
            url: primary.href,
            account: "",
            time: "",
            desc: "",
            text: a.innerText.replace(/\s+/g, " ").trim(),
          };
        });
    }, { heading: t.heading, kind: t.kind });

    const sourceHtml = t.kind === "hot" ? await page.evaluate(() => document.documentElement.outerHTML) : "";
    const sourceByUrl = new Map(extractXhsItems(sourceHtml).map((item) => [canonical(item.href), item]));

    const items = raw
      .filter((r) => r.url && r.url.startsWith("http"))
      .map((r, i) => {
        let extra = "";
        let description = "";
        let enriched = {};
        if (t.kind === "wechat") {
          extra = [r.account, r.time].filter(Boolean).join(" · ");
          description = r.desc;
        } else if (t.kind === "hot") {
          extra = hotExtra(r.text);
          const source = sourceByUrl.get(canonical(r.url));
          enriched = source ? mapXhsItem(source, { imageBase: t.imageBase ?? "" }) : {};
        } else {
          extra = priceExtra(r.text);
        }
        return { rank: i + 1, title: r.title, url: r.url, extra, description, ...enriched };
      });

    if (items.length < (t.minItems ?? 5)) throw new Error(`只解析到 ${items.length} 条，疑似页面结构变化`);
    boards.push({ hashid: t.hashid, name: t.name, display: t.display, domain: t.domain, group: t.group, groups: t.groups ?? [t.group], source_fetched_at: new Date().toISOString(), items });
    console.log(`[rebang] ${t.name}: ${items.length} 条 · 首条「${items[0].title.slice(0, 24)}」· ${items[0].extra || "无标签"}`);
  } catch (e) {
    boards.push({
      hashid: t.hashid,
      name: t.name,
      display: t.display,
      domain: t.domain,
      group: t.group,
      groups: t.groups ?? [t.group],
      items: [],
      error: String(e?.message ?? e),
    });
    console.log(`[rebang] ${t.name}: 失败 ${e.message}`);
  }
}

const fs = await import("node:fs/promises");
await fs.mkdir(`${HOME}/rebang`, { recursive: true });
await fs.writeFile(OUT, JSON.stringify({ attempted_at: attemptedAt, fetched_at: new Date().toISOString(), boards }, null, 1));
console.log(`[rebang] 已写 ${OUT}`);

await task.finish({ keep: [] });
