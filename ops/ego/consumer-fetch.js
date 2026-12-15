// 消费者单任务抓取器（ego-browser 版），由 ops/ego-consumer.mjs 经 `ego-browser nodejs` 调用。
//
// 与 ops/ego/fetch-rebang.js 同一套选择器与等待口径：优先完整表头表格列，
// 回退 article 卡片；不在此重复实现第二份解析规则。
//
// 输出：$HOTLENS_HOME/consumer/consumer-latest.json
//   { attempted_at, fetched_at, boards: [{ hashid, name, display, domain, group, items, error? }] }
//
// 生命周期：主体 try/catch，finally 一定 await task.finish({ keep: [] })；
// 成功、解析失败、子进程超时都必须收尾，不留残留 task space。

const HOME = process.env.HOTLENS_HOME ?? `${(await import("node:os")).homedir()}/.hotlens`;
const OUT = `${HOME}/consumer/consumer-latest.json`;

const { readFileSync, writeFileSync, mkdirSync } = await import("node:fs");
const TARGETS = JSON.parse(readFileSync(`${HOME}/ego/rebang-targets.json`, "utf8"));
const { extractXhsItems, mapXhsItem } = await import(`file://${HOME}/lib/xhs-item.mjs`);
const canonical = (value) => {
  try {
    const url = new URL(value);
    url.hash = "";
    return url.href;
  } catch {
    return value;
  }
};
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

const task = await taskSpace("hotlens consumer " + Date.now());
const page = task.page("p1");
const boards = [];

try {
  for (const target of TARGETS) {
    if (process.env.HOTLENS_TARGET && target.hashid !== process.env.HOTLENS_TARGET) continue;
    try {
      await page.goto(target.url, { timeout: 45000 });
      await page.waitForSelector(target.waitFor, { timeout: 40000 });
      await page.waitForFunction(
        (t) => {
          const cardSelector = t.kind === "wechat"
            ? 'article a[href*="mp.weixin.qq.com"]'
            : "article a[data-item-primary-link]";
          if (document.querySelectorAll(cardSelector).length >= 5) return true;
          const norm = (value) => (value || "").replace(/\s+/g, " ").trim();
          const rows = [...document.querySelectorAll("table tr")];
          if (rows.length < 3) return false;
          const headers = [...rows[1].querySelectorAll("td,th")];
          const index = headers.findIndex((cell) => norm(cell.innerText) === t.heading);
          if (index < 0) return false;
          return rows.slice(2).filter((row) => row.querySelectorAll("td,th")[index]?.querySelector('a[data-item-hover-link][href]')).length >= 5;
        },
        { heading: target.heading, kind: target.kind },
        { timeout: 40000 },
      );

      const raw = await page.evaluate((t) => {
        const norm = (value) => (value || "").replace(/\s+/g, " ").trim();
        const rows = [...document.querySelectorAll("table tr")];
        const headers = [...(rows[1]?.querySelectorAll("td,th") || [])];
        const index = headers.findIndex((cell) => norm(cell.innerText) === t.heading);
        const tableItems = index < 0 ? [] : rows.slice(2).flatMap((row) => {
          const cell = row.querySelectorAll("td,th")[index];
          const link = cell?.querySelector('a[data-item-hover-link][href]');
          if (!link) return [];
          return [{ title: norm(link.getAttribute("title") || link.textContent), url: link.href, account: "", time: "", desc: "", text: norm(cell.innerText) }];
        });
        if (tableItems.length >= 5) return tableItems;

        const arts = [...document.querySelectorAll("article")];
        if (t.kind === "wechat") {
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
            return { title: rawTitle.trim(), url: primary.href, account: "", time: "", desc: "", text: a.innerText.replace(/\s+/g, " ").trim() };
          });
      }, { heading: target.heading, kind: target.kind });

      const sourceHtml = target.kind === "hot" ? await page.evaluate(() => document.documentElement.outerHTML) : "";
      const sourceByUrl = new Map(extractXhsItems(sourceHtml).map((item) => [canonical(item.href), item]));

      const items = raw
        .filter((r) => r.url && r.url.startsWith("http"))
        .map((r, i) => {
          let extra = "";
          let description = "";
          let enriched = {};
          if (target.kind === "wechat") {
            extra = [r.account, r.time].filter(Boolean).join(" · ");
            description = r.desc;
          } else if (target.kind === "hot") {
            extra = hotExtra(r.text);
            const source = sourceByUrl.get(canonical(r.url));
            enriched = source ? mapXhsItem(source, { imageBase: target.imageBase ?? "" }) : {};
          } else {
            extra = priceExtra(r.text);
          }
          return { rank: i + 1, title: r.title, url: r.url, extra, description, ...enriched };
        });

      if (items.length < (target.minItems ?? 5)) throw new Error(`只解析到 ${items.length} 条，疑似页面结构变化`);
      boards.push({
        hashid: target.hashid,
        name: target.name,
        display: target.display,
        domain: target.domain,
        group: target.group,
        groups: target.groups ?? [target.group],
        source_fetched_at: new Date().toISOString(),
        items,
      });
      console.log(`[consumer] ${target.name}: ${items.length} 条 · 首条「${items[0].title.slice(0, 24)}」`);
    } catch (e) {
      boards.push({
        hashid: target.hashid,
        name: target.name,
        display: target.display,
        domain: target.domain,
        group: target.group,
        groups: target.groups ?? [target.group],
        items: [],
        error: String(e?.message ?? e),
      });
      console.log(`[consumer] ${target.name}: 失败 ${e.message}`);
    }
  }
} finally {
  await task.finish({ keep: [] });
}

mkdirSync(`${HOME}/consumer`, { recursive: true });
writeFileSync(OUT, JSON.stringify({ attempted_at: attemptedAt, fetched_at: new Date().toISOString(), boards }, null, 1));
console.log(`[consumer] 已写 ${OUT}`);
