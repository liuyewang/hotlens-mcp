const day = 86400000;
const dateInChina = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
const timestamp = value => typeof value === "string" && /T.*(Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;

function checkEdition(data, expected, now) {
  const generated = timestamp(data.generated_at);
  if (data.date !== expected || !(generated <= now) || dateInChina(generated) !== expected) {
    throw Error("wrong edition date or generation time");
  }
  for (const platform of ["weibo", "douyin", "zhihu", "bilibili"]) {
    const boards = data.boards.filter(b => b.platform === platform);
    if (boards.length !== 1 || !boards[0].items?.length) throw Error(platform + " missing or duplicated");
    for (const item of boards[0].items) {
      if (!Number.isInteger(item.rank) || item.rank < 1 || !item.title?.trim() || !item.title_en?.trim() || !/^https?:\/\//.test(item.url) ||
          !(timestamp(item.source_fetched_at) <= generated)) throw Error(platform + " incomplete item or invalid time");
    }
  }
}

export async function auditPublicData(registry, read, now = Date.now()) {
  // Publication starts at 09:10 Shanghai. Allow until 10:00 before counting a missing day.
  const end = now - 10 * 3600000;
  const due = dateInChina(end);
  const errors = [];
  async function check(path, validate) {
    try { validate(await read(path)); }
    catch (err) { errors.push(path + ": " + err.message); }
  }
  await check("/brief", data => {
    if (![due, dateInChina(now)].includes(data.date)) throw Error("latest edition overdue or misdated");
    checkEdition(data, data.date, now);
  });
  for (let i = 0; i < 7; i++) {
    const date = dateInChina(end - i * day);
    await check("/brief/" + date, data => checkEdition(data, date, now));
  }
  for (const category of new Set(registry.boards.flatMap(b => b.categories))) {
    await check("/v1/snapshot/" + category + "?boards=50", ({ data }) => {
      if (data.category !== category) throw Error("wrong category");
      for (const spec of registry.boards.filter(b => b.categories.includes(category))) {
        const matches = data.boards.filter(b => b.hashid === spec.hashid);
        const b = matches[0];
        const policy = registry.defaults[spec.source];
        const age = now - timestamp(b?.source_fetched_at);
        if (matches.length !== 1 || !Array.isArray(b.items) || b.items.length < (spec.min_items ?? policy.min_items)) {
          errors.push(category + "/" + spec.hashid + ": missing, duplicate or short board");
        } else if (!(age >= 0 && age <= (spec.fresh_after_minutes ?? policy.fresh_after_minutes) * 60000) ||
            b.stale !== false || b.degraded !== false || b.availability?.status !== "fresh" || b.availability.degraded !== false) {
          errors.push(category + "/" + spec.hashid + ": check freshness and degradation, age in seconds " + Math.floor(age / 1000));
        }
      }
    });
  }
  return errors;
}
