import { createHmac } from "node:crypto";
import { liveOrigin, validEmail } from "./report-mail.mjs";

import { file } from "./report-editions.mjs";
export const prefix = env => "prod/" + env.WAFFO_STORE_ID + "/";
const random = () => crypto.randomUUID().replaceAll("-", "");
const hash = (env, value) => createHmac("sha256",env.LIVE_ACCESS).update(value).digest("hex");
const once = {onlyIf:{etagDoesNotMatch:"*"}};

export async function sendText(env, to, subject, text, id) {
  const res = await fetch("https://api.resend.com/emails", {
    method:"POST", redirect:"manual", signal:AbortSignal.timeout(6000),
    headers:{"Content-Type":"application/json",Authorization:"Bearer " + env.RESEND_API_KEY,"Idempotency-Key":id},
    body:JSON.stringify({from:"HotLens <support@hotlens.ai>",to:[to],subject,text}),
  });
  if (!res.ok || !(await res.json()).id) throw Error("Mail unavailable");
}

async function limit(env, key, max) {
  const path = "limits/" + hash(env,key);
  const old = await env.REPORTS.get(path);
  const count = old ? Number(await old.text()) : 0;
  return count < max && !!await env.REPORTS.put(path,String(count+1),
    old ? {onlyIf:{etagMatches:old.etag}} : once);
}

export async function invite(env, email, ip, send = sendText) {
  if (!validEmail(email) || email.length > 64 || !ip) return 400;
  const now = Date.now();
  const slot = Math.floor(now / 600000);
  if (!await limit(env,"ip/"+slot+"/"+ip,4) ||
      !await limit(env,"email/"+slot+"/"+email.toLowerCase(),2) ||
      !await limit(env,"day/"+new Date(now).toISOString().slice(0,10),25)) return 429;
  const token = random()+random();
  const key = hash(env,"purchase/"+token);
  const row = { email:email.toLowerCase(), expires:now+900000, sha256:env.EV_SHA256, product:env.EV_PRODUCT };
  if (!await env.REPORTS.put("verify/"+key,JSON.stringify(row),once)) throw Error("Reservation");
  await send(env,email,"Confirm your email for HotLens China EV Intelligence",
    "No payment has been taken. Continue to the US$19 one-time checkout (plus applicable tax) for the December 21, 2026 reporting guide. This link expires in 15 minutes.\n\n"+
    liveOrigin+"/confirm#"+token+"\n\nIf you did not request this, ignore this email. Questions? support@hotlens.ai",key);
  return 202;
}

export async function startOrder(env, client, token) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const bucket = env.REPORTS;
  const key = "verify/"+hash(env,"purchase/"+token);
  const obj = await bucket.get(key);
  const row = await obj?.json();
  if (!row || row.expires <= Date.now() || row.sha256 !== env.EV_SHA256 || row.product !== env.EV_PRODUCT || !validEmail(row.email)) return null;
  const id = "hl-ev-prod-"+random();
  if (!await bucket.put(key,"{}",{onlyIf:{etagMatches:obj.etag}})) return null;
  const params = { productId:env.EV_PRODUCT, currency:"USD", language:"en", buyerEmail:row.email,
    lockBuyerEmail:true, allowPromotionCodes:false, orderMerchantExternalId:id };
  const record = {...params,mode:"prod",verified:true,created:Date.now(),storeId:env.WAFFO_STORE_ID,
    subtotal:"19.00",file,sha256:env.EV_SHA256};
  if (!await bucket.put(prefix(env)+"checkouts/"+id,JSON.stringify(record),once)) throw Error("Reservation");
  const result = await client.checkout.anonymous.create(params,{idempotencyKey:id});
  const target = new URL(result.checkoutUrl);
  if (target.origin !== "https://pancake.waffo.ai" || target.username || target.password) throw Error("Origin");
  return target.href;
}

export function purchasePage(confirm) {
  const nonce = crypto.randomUUID();
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>China EV Intelligence · HotLens</title>
<link rel="icon" href="https://hotlens.ai/favicon.svg?v=2" type="image/svg+xml">
<link rel="apple-touch-icon" href="https://hotlens.ai/apple-touch-icon.png?v=2">
<style nonce="${nonce}">body{margin:7vh auto;padding:0 22px;max-width:480px;color:#142843;font:17px/1.5 system-ui}a{color:#1058b4}h1{line-height:1.14}input,button{box-sizing:border-box;display:block;width:100%;border-radius:12px;padding:14px;font:inherit;margin:10px 0;border:1px solid #8397b2}button{background:#1058b4;color:white;cursor:pointer}button:disabled{opacity:.6}small{display:block;margin:22px 0}</style>
<main><a href="https://hotlens.ai/china-ev">HotLens</a> · December 21, 2026
<h1>China EV Intelligence</h1>
<p>Five story leads on NIO, DENZA, AITO, BYD and Zeekr. Get 15 interview questions, Chinese search terms and eight source links in a five-page PDF and CSV worksheet. AI-assisted, in English.</p>
<p><strong>US$19 once</strong> plus applicable tax. No subscription. Full refund within 7 days of purchase.</p>
<p>Waffo handles payment. After confirmation, we send the final email address on your Waffo order a private ZIP download link valid for 30 minutes. Contact support for a new link.</p>
<form>${confirm ? "" : '<label>Email for checkout and delivery<input type="email" required autocomplete="email" maxlength="64"></label>'}
<button disabled>${confirm?"Continue to Waffo":"Email me a checkout link"}</button></form>
<noscript>Enable JavaScript to continue.</noscript><p role="status"></p>
${confirm ? '<p id="restart" hidden><a href="/buy">Request a new checkout link</a></p>' : ""}
<small>By continuing you accept the <a href="https://hotlens.ai/terms">Terms of Service</a>. <a href="https://hotlens.ai/privacy">Privacy Policy</a> · <a href="mailto:support@hotlens.ai">support@hotlens.ai</a></small></main>
<script nonce="${nonce}">
const token=location.hash.slice(1),confirming=${confirm},button=document.querySelector("button"),msg=document.querySelector("[role=status]");
history.replaceState(null,"",location.pathname);
button.disabled=confirming&&!/^[a-f0-9]{64}$/.test(token);
if(button.disabled){
 msg.textContent="Open the full link from your email or request another one.";
 document.getElementById("restart").hidden=false;
}
document.querySelector("form").onsubmit=async e=>{
 e.preventDefault();button.disabled=true;msg.textContent="Please wait…";
 try{
 const r=await fetch(confirming?"/checkout":"/verify",{method:"POST",redirect:"error",body:confirming?token:document.querySelector("input").value.trim()});
 if(r.status===202){msg.textContent="Check your inbox and spam folder. Your checkout link expires in 15 minutes.";return}
 if(r.status===201){location.assign((await r.json()).checkoutUrl);return}
 if(confirming&&r.status===410){
   msg.textContent="This link has expired, was already used or belongs to an earlier edition. If you already paid, check your email for the report.";
   document.getElementById("restart").hidden=false;
   return;
 }
 msg.textContent=r.status===429?"Please wait before requesting another link.":"Checkout unavailable. Contact support before retrying.";
 }catch{msg.textContent="Connection lost. Check your email or contact support before retrying."}
 if(!confirming)button.disabled=false;
};
</script></html>`,{headers:{"Content-Type":"text/html;charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer",
    "X-Robots-Tag":"noindex","Content-Security-Policy":`default-src 'none'; img-src https://hotlens.ai/favicon.svg https://hotlens.ai/apple-touch-icon.png; connect-src 'self'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`}});
}
