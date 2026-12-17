// Only call on a newly created task, before navigating to any external site.
// Ego Lite 0.6.5.30 can reject even url() on its internal new-tab page.
export async function initialPage(task) {
  const page = task.page("p1");
  try {
    await page.url();
    return page;
  } catch (error) {
    if (error?.message !== "Not allowed") throw error;
    const tabs = await task.tabs();
    const first = tabs[0];
    if (tabs.length !== 1 || first.label !== "p1" || first.openedBy !== "agent" ||
        first.url !== "chrome://newtab/") throw error;
    return task.newPage();
  }
}

// A card may contain two primary links. Count populated rows, not anchors.
// Keep accepting short boards when fewer than 20 rows are actually available.
export async function waitForBoard(page, target) {
  await page.waitForFunction(({ kind, heading, minimum, deadline }) => {
    const link = kind === "wechat" ? 'a[href*="mp.weixin.qq.com"]' : "a[data-item-primary-link]";
    const needed = Date.now() < deadline ? Math.max(20, minimum) : minimum;
    const cards = [...document.querySelectorAll("article")];
    if (cards.filter(card => card.querySelector(link)).length >= needed) return true;
    const rows = [...document.querySelectorAll("table tr")];
    if (rows.length < 3) return false;
    const headers = [...rows[1].querySelectorAll("td,th")];
    const index = headers.findIndex(cell => (cell.innerText || "").replace(/\s+/g, " ").trim() === heading);
    return index >= 0 && rows.slice(2).filter(row =>
      row.querySelectorAll("td,th")[index]?.querySelector("a[data-item-hover-link][href]")).length >= needed;
  }, {
    kind: target.kind, heading: target.heading, minimum: target.minItems ?? 5, deadline: Date.now() + 6000,
  }, { timeout: 40000 });
}
