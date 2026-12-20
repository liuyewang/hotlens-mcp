// Preflight only. No customer checkout or payment mutations.
import { WaffoPancake } from "@waffo/pancake-ts";
import { createHash, timingSafeEqual } from "node:crypto";

const digest = value => createHash("sha256").update(value).digest("hex");
const shop = "b9fc881d179a07fb57de24fa254018ae2570fbde68d7c17e5a27453e6409ef39";
const query = `query($store:String!){
  me { id }
  onetimeProducts(storeId:$store,limit:10,offset:0) {
    id status prices {currency priceInfo {amount}}
  }
}`;

export async function inspect(env, transport = (url, init) => globalThis.fetch(url, init), probe = {}) {
  if (env.WAFFO_MODE !== "prod" || digest(env.WAFFO_STORE_ID ?? "") !== shop ||
      !env.WAFFO_MERCHANT_ID || !env.WAFFO_PRIVATE_KEY) throw Error("scope");
  probe.stage = "sign";
  const client = new WaffoPancake({
    merchantId: env.WAFFO_MERCHANT_ID, privateKey: env.WAFFO_PRIVATE_KEY,
    fetch: async (url, init) => {
      if (new URL(url).origin !== "https://api.waffo.ai") throw Error("origin");
      probe.stage = "connect";
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      let res;
      try {
        res = await transport(url, { ...init, redirect: "manual", signal: controller.signal });
      } finally { clearTimeout(timer); }
      probe.stage = "response-" + res.status;
      if (!res.ok || res.headers.get("x-waffo-environment") !== "prod") throw Error("environment");
      return res;
    },
  });
  const { data, errors } = await client.graphql.query({ query, variables: {store: env.WAFFO_STORE_ID} });
  probe.stage = "lookup";
  if (errors?.length || data?.me?.id !== env.WAFFO_MERCHANT_ID || !Array.isArray(data.onetimeProducts))
    throw Error("lookup");
  return { checkout: false, productsOnFirstPage: data.onetimeProducts.length };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const auth = request.headers.get("Authorization") || "";
    if (url.protocol !== "https:" || request.method !== "POST" || url.pathname !== "/check" ||
        url.search || !/^[a-f0-9]{64}$/.test(env.LIVE_ACCESS ?? "") ||
        !timingSafeEqual(Buffer.from(digest(auth)), Buffer.from(digest("Bearer " + env.LIVE_ACCESS))))
      return new Response(null, {status:404});
    const probe = {stage:"scope"};
    try {
      return Response.json(await inspect(env, undefined, probe), {headers:{"Cache-Control":"no-store"}});
    } catch { return Response.json(probe, {status:503,headers:{"Cache-Control":"no-store"}}); }
  },
};
