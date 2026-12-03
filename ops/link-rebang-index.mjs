// 把 rebang 分片里的榜登记进 snapshot:index。
// 平时由 rebang-fetch.mjs 自己写；这里用于修历史遗留的映射缺失，
// 也可以手动跑：CF_TOKEN=... node ~/.hotlens/link-rebang-index.mjs
const NS = "21ecc4bba8ce4154af601fa04a694239";
const ACCT = "a334f876508f607b0fd8e3c5ae66d5ac";
if (process.env.HOTLENS_ALLOW_LEGACY_KV !== "1") {
  console.error("link-rebang-index 仅用于旧 KV 迁移；正常发布请走 R2 ingest。确认迁移时显式设置 HOTLENS_ALLOW_LEGACY_KV=1。");
  process.exit(2);
}
const TOKEN = process.env.CF_TOKEN;
const base = `https://api.cloudflare.com/client/v4/accounts/${ACCT}/storage/kv/namespaces/${NS}/values`;
const H = { Authorization: `Bearer ${TOKEN}` };

const get = async (k) => {
  const r = await fetch(`${base}/${encodeURIComponent(k)}`, { headers: H });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`get ${k} ${r.status}`);
  return r.json();
};
const put = async (k, v) => {
  const r = await fetch(`${base}/${encodeURIComponent(k)}`, { method: "PUT", headers: H, body: JSON.stringify(v) });
  if (!r.ok) throw new Error(`put ${k} ${r.status} ${await r.text()}`);
};

const shard = await get("snapshot:rebang:0");
const index = (await get("snapshot:index")) ?? { generated_at: new Date().toISOString(), boards: {} };
index.boards = index.boards ?? {};
let n = 0;
for (const b of shard?.boards ?? []) {
  if (b.error) continue;
  index.boards[b.hashid] = "rebang:0";
  n += 1;
}
index.relinked_at = new Date().toISOString();
await put("snapshot:index", index);
console.log(`已登记 ${n} 个 rebang 榜，index 现有 ${Object.keys(index.boards).length} 条`);
for (const b of shard?.boards ?? []) console.log(` - ${b.hashid} ${b.name} ${b.items?.length ?? 0} 条`);
