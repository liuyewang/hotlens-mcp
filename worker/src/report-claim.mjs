// Private payment origin only. The invitation travels in a URL fragment, never a query.
export function claimPage(request) {
  const url = new URL(request.url);
  const nonce = crypto.randomUUID();
  const headers = {
    "Cache-Control": "private, no-store",
    "Content-Type": "text/html; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
    "Content-Security-Policy": `default-src 'none'; img-src https://hotlens.ai/favicon.svg https://hotlens.ai/apple-touch-icon.png; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
  };
  if (url.protocol !== "https:" || url.pathname !== "/claim" || url.search || request.method !== "GET") {
    return new Response(null, { status: 404, headers });
  }
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Get your report · HotLens</title>
<link rel="icon" href="https://hotlens.ai/favicon.svg?v=2" type="image/svg+xml">
<link rel="apple-touch-icon" href="https://hotlens.ai/apple-touch-icon.png?v=2">
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;color:#101d34;background:#f3f7fb;font:17px/1.55 -apple-system,BlinkMacSystemFont,Arial,sans-serif}
main,footer{width:min(100% - 32px,540px);margin:auto}
main{margin-top:clamp(24px,10vh,110px);background:white;border:1px solid #dce5ee;border-radius:20px;padding:clamp(20px,6vw,44px)}
a{color:#075bbb;text-underline-offset:3px}header{display:flex;align-items:center;gap:9px;font-size:21px;font-weight:700}
svg{width:34px;height:34px}h1{margin:36px 0 14px;font-size:clamp(29px,6vw,40px);letter-spacing:-.035em;line-height:1.12}
p,footer{color:#53647b}button{width:100%;font:inherit;font-weight:600;background:#075bbb;color:white;padding:14px;border:0;border-radius:12px;cursor:pointer}
button:disabled{opacity:.7}button:focus-visible,a:focus-visible{outline:3px solid #1674dc;outline-offset:4px}
footer{font-size:14px;padding:20px 6px;display:flex;gap:10px 20px;flex-wrap:wrap}
</style></head><body>
<main><header><svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
 <defs><clipPath id="lens"><circle cx="32" cy="32" r="31"/></clipPath></defs>
 <g clip-path="url(#lens)">
  <path fill="#123869" d="M0 0h64v64H0z"/>
  <circle cx="37" cy="24.5" r="14.5" fill="#ff9262"/>
  <path fill="#94e2fc" d="M0 42Q14 38 25 29T65 19V64H0Z"/>
  <path fill="#fff" d="M0 49C22 47 32 26 65 28v36H0Z"/>
  <path fill="#0e70e2" d="M0 56C24 58 35 34 65 38v26H0Z"/>
  <path fill="#123869" d="M3 63Q25 64 40 54T67 48v19H3Z"/>
 </g>
</svg> HotLens</header>
<h1>Get your report</h1>
<p>Your ZIP file includes the five-page PDF and a CSV of sources.</p>
<button hidden>Download report</button>
<p role="status" aria-live="polite"></p>
<noscript>Enable JavaScript, then reopen the link in your email.</noscript>
</main>
<footer><a href="mailto:support@hotlens.ai">support@hotlens.ai</a>
<a href="https://hotlens.ai/privacy">Privacy Policy</a><a href="https://hotlens.ai/terms">Terms of Service</a></footer>
<script nonce="${nonce}">
let token = location.hash.slice(1);
// Keep only a tab selector and deadline in this history entry. The session
// secret remains in an HttpOnly cookie. Never restore over a fresh email link.
const prior = location.hash ? null : history.state;
let tab = prior && prior.until > Date.now() && /^[a-f0-9]{32}$/.test(prior.tab) ? prior.tab : null;
history.replaceState(tab ? prior : null, "", "/claim");
const button = document.querySelector("button");
const status = document.querySelector('[role="status"]');
const unavailable = () => {
  tab = null;
  token = "";
  history.replaceState(null, "", "/claim");
  button.hidden = true;
  status.textContent = "This link is unavailable or has expired. Email support from your purchase address for a new link.";
};
if (tab) {
  button.hidden = false;
  button.textContent = "Download again";
  status.textContent = "You can retry in this tab for 15 minutes from your first request.";
} else if (/^[a-f0-9]{64}$/.test(token)) {
  button.hidden = false;
  status.textContent = "Use this link once within 30 minutes of issue. Keep this tab open while downloading.";
} else unavailable();
button.onclick = async () => {
  if (button.disabled || button.hidden) return;
  button.disabled = true;
  status.textContent = "Preparing your download…";
  try {
    if (!tab) {
      const receipt = await fetch("/redeem", { method: "POST", body: token, redirect: "error" });
      if (receipt.status === 404) return unavailable();
      if (receipt.status !== 204) throw Error();
      token = "";
      tab = receipt.headers.get("X-Report-Tab");
      if (!/^[a-f0-9]{32}$/.test(tab)) return unavailable();
      history.replaceState({ tab, until: Date.now() + 900000 }, "", "/claim");
    }
    const res = await fetch("/download", { headers: { "X-Report-Tab": tab }, redirect: "error" });
    if (res.status === 404) return unavailable();
    const name = /filename="(HotLens-[a-zA-Z0-9-]+[.]zip)"/.exec(res.headers.get("Content-Disposition"));
    if (!res.ok || !name || res.headers.get("Content-Type") !== "application/zip") throw Error();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await res.blob());
    link.download = name[1];
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    button.textContent = "Download again";
    status.textContent = "Download requested. Check your Downloads folder. You can retry in this tab for 15 minutes from the first request.";
  } catch {
    button.textContent = "Try again";
    status.textContent = "We couldn’t start your download. Try again or email support if the problem continues.";
  } finally {
    button.disabled = false;
  }
};
</script></body></html>`, { headers });
}
