// rebang.today 三个自建榜统一抓取器（ego-browser 版）
//
// 为什么全走浏览器：三个榜的技术栈不一样，但浏览器对它们都成立——
//   小红书、拼多多 是 SSR，curl 本来能解析；微信公众号 是纯客户端渲染，
//   curl 只能拿到骨架屏（data-testid="latest-list-loading-row"）。
//   既然公众号必须开浏览器，就把另外两个也并进来：一套提取逻辑、
//   一处改版跟着改，比维护「curl 抓两个 + 浏览器抓一个」两套路径省事。
//
// 一次 task space 里 goto 三次，只付一次浏览器启动成本（约 3 秒），
// 三个页面合计约 25-35 秒。
//
// 输出：$HOTLENS_HOME/rebang/rebang-latest.json（默认 ~/.hotlens）
//   { fetched_at, boards: [{ hashid, name, display, domain, group, items, error? }] }

const HOME = process.env.HOTLENS_HOME ?? `${(await import("node:os")).homedir()}/.hotlens`;
const OUT = `${HOME}/rebang/rebang-latest.json`;

const TARGETS = [
  {
    key: "xiaohongshu",
    hashid: "L4MdA5ldxD",
    name: "小红书",
    display: "热榜",
    domain: "xiaohongshu.com",
    group: "ent",
    groups: ["ent", "general"],
    url: "https://rebang.today/ent?tab=xiaohongshu",
    waitFor: 'article a[data-item-primary-link]',
    kind: "hot",
  },
  {
    key: "pdd",
    hashid: "ARe1QZ2e7n",
    name: "拼多多",
    display: "实时热销",
    domain: "yangkeduo.com",
    group: "shopping",
    groups: ["shopping"],
    url: "https://rebang.today/shopping?tab=pdd",
    waitFor: 'article a[data-item-primary-link]',
    kind: "price",
  },
  {
    key: "wechat",
    hashid: "WxPub00001",
    name: "微信公众号",
    display: "最新",
    domain: "mp.weixin.qq.com",
    group: "ent",
    // 主分类 ent（用户口径），但实测前 20 条里科技/财经/时评占六成，
    // 所以把 general/news/tech 一并标上：查 category=tech 时不该漏掉它。
    groups: ["ent", "general", "news", "tech"],
    url: "https://rebang.today/?tab=wechat",
    waitFor: 'article a[href*="mp.weixin.qq.com"]',
    kind: "wechat",
  },
];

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

    const raw = await page.evaluate((kind) => {
      const arts = [...document.querySelectorAll("article")];
      if (kind === "wechat") {
        return arts
          .filter((a) => a.querySelector('a[href*="mp.weixin.qq.com"]'))
          .map((a) => {
            const link = a.querySelector('a[href*="mp.weixin.qq.com"]');
            const titleEl = a.querySelector("a[data-item-title-link]");
            const descEl = a.querySelector("a.mt-2.hidden");
            const accEl = a.querySelector("span.min-w-0.truncate");
            const timeEl = a.querySelector("span.shrink-0.font-medium");
            return {
              title: titleEl ? titleEl.textContent.trim() : link.textContent.trim(),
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
            // innerText 而不是 textContent：后者会把「11-28」和「1405万」粘成
            // 「11-281405万」，日期与热度之间的空格丢了，正则就断了。
            text: a.innerText.replace(/\s+/g, " ").trim(),
          };
        });
    }, t.kind);

    const items = raw
      .filter((r) => r.url && r.url.startsWith("http"))
      .map((r, i) => {
        let extra = "";
        let description = "";
        if (t.kind === "wechat") {
          extra = [r.account, r.time].filter(Boolean).join(" · ");
          description = r.desc;
        } else if (t.kind === "hot") {
          extra = hotExtra(r.text);
        } else {
          extra = priceExtra(r.text);
        }
        return { rank: i + 1, title: r.title, url: r.url, extra, description };
      });

    if (items.length < 5) throw new Error(`只解析到 ${items.length} 条，疑似页面结构变化`);
    boards.push({ hashid: t.hashid, name: t.name, display: t.display, domain: t.domain, group: t.group, groups: t.groups ?? [t.group], items });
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
await fs.writeFile(OUT, JSON.stringify({ fetched_at: new Date().toISOString(), boards }, null, 1));
console.log(`[rebang] 已写 ${OUT}`);

await task.finish({ keep: [] });
