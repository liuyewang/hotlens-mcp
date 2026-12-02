import { spawn } from "node:child_process";

const proc = spawn("node", ["dist/index.js"], { stdio: ["pipe", "pipe", "inherit"] });

let buf = "";
let initDone = false;
let toolsSeen = false;

const send = (obj) => proc.stdin.write(JSON.stringify(obj) + "\n");

function finish(code, msg) {
  if (msg) console.log(msg);
  try {
    proc.kill();
  } catch {}
  process.exit(code);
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

    if (msg.id === 1 && !initDone) {
      initDone = true;
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
      continue;
    }

    if (msg.id === 2 && !toolsSeen) {
      toolsSeen = true;
      const names = (msg.result?.tools ?? []).map((t) => t.name);
      console.log("TOOLS:", names.join(", "));
      if (names.length !== 3) finish(1, "EXPECTED 3 TOOLS");
      send({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "list_hot_topics", arguments: { platform: "juejin", limit: 2 } },
      });
      continue;
    }

    if (msg.id === 3) {
      const text = msg.result?.content?.[0]?.text ?? "";
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        finish(1, "CALL RESULT NOT JSON: " + text.slice(0, 200));
      }
      if (msg.result?.isError) finish(1, "CALL ERRORED: " + text.slice(0, 200));
      console.log("CALL OK, items:", parsed.count, "cached:", parsed.cached);
      finish(0, "MCP SMOKE PASSED");
    }
  }
});

send({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "smoke", version: "1.0.0" },
  },
});

setTimeout(() => finish(1, "TIMEOUT"), 15000);
