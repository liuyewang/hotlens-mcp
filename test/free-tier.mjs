import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

/**
 * Proves the free tier works with no key at all.
 *
 * Runs from /tmp on purpose: `loadDotEnv` reads the current directory, so
 * starting anywhere inside the repo would pick up the developer's own .env and
 * quietly prove the opposite of what this test claims. The env is also scrubbed
 * of the two variable names that could supply a key.
 *
 * `fileURLToPath`, not `URL.pathname`: this repo lives under a Chinese path, and
 * the raw pathname arrives percent-encoded, which made node look for a file
 * literally named "%E7%83%AD...".
 */
const pkgRoot = fileURLToPath(new URL("..", import.meta.url));
const proc = spawn("node", [`${pkgRoot}dist/index.js`], {
  cwd: "/tmp",
  stdio: ["pipe", "pipe", "inherit"],
  env: { ...process.env, HOTLENS_TOPHUB_KEY: "", tophub_data_key: "" },
});

// `news` and the WeChat board, not shopping/finance: those two verticals have
// no snapshot published while the aggregator balance is empty, and a test that
// asserts a vertical we know is unpublished would fail for a reason that has
// nothing to do with the free tier working.
const CASES = [
  { category: "news", limit: 3 },
  { category: "news", boards: 6, limit: 2 },
  { board: "mproPpoq6O", limit: 3 },
];

let buf = "";
let step = 0;
let callId = 1;
let timer;

const send = (obj) => proc.stdin.write(JSON.stringify(obj) + "\n");

function finish(code, msg) {
  if (msg) console.log(msg);
  clearTimeout(timer);
  try {
    proc.kill();
  } catch {}
  process.exit(code);
}

function nextCase() {
  if (step >= CASES.length) {
    finish(0, "FREE TIER PASSED (no key, 3 calls)");
    return;
  }
  const args = CASES[step];
  console.log(`CALL ${step + 1}/${CASES.length}: ${JSON.stringify(args)}`);
  send({ jsonrpc: "2.0", id: callId, method: "tools/call", params: { name: "list_hot_topics", arguments: args } });
}

proc.stdout.on("data", (chunk) => {
  buf += chunk.toString();
  const lines = buf.split("\n");
  buf = lines.pop() ?? "";

  for (const line of lines) {
    if (!line.trim()) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }

    if (msg.id === 100) {
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      nextCase();
      continue;
    }

    if (msg.id === callId) {
      const text = msg.result?.content?.[0]?.text ?? "";
      if (msg.result?.isError) finish(1, `CALL FAILED: ${text.slice(0, 300)}`);
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        finish(1, `NOT JSON: ${text.slice(0, 200)}`);
      }
      const sample = parsed.items?.[0]?.title ?? "(none)";
      console.log(`  ok → ${parsed.count} items, first: ${String(sample).slice(0, 40)}`);
      if (!parsed.count) finish(1, "ZERO ITEMS");
      step += 1;
      callId += 1;
      nextCase();
    }
  }
});

send({
  jsonrpc: "2.0",
  id: 100,
  method: "initialize",
  params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "free-tier", version: "1.0.0" } },
});

timer = setTimeout(() => finish(1, `TIMEOUT at step ${step + 1}`), 60000);
