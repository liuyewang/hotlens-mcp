import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const opsDir = join(import.meta.dirname, "..", "ops");

function read(rel) {
  return readFileSync(join(opsDir, rel), "utf8");
}

test("consumer plist parses and pins label, interval, args and logs", () => {
  const xml = read("ego-consumer.plist");
  assert.match(xml, /<\?xml version="1\.0"/);
  assert.match(xml, /<!DOCTYPE plist/);
  assert.match(xml, /<plist version="1\.0">/);

  const label = /<key>Label<\/key>\s*<string>([^<]+)<\/string>/.exec(xml)?.[1];
  assert.equal(label, "ai.hotlens.ego-consumer");

  const interval = /<key>StartInterval<\/key>\s*<integer>(\d+)<\/integer>/.exec(xml)?.[1];
  assert.equal(Number(interval), 300);

  const runAtLoad = /<key>RunAtLoad<\/key>\s*<(true|false)\s*\/>/.exec(xml)?.[1];
  assert.equal(runAtLoad, "false");

  const argsMatch = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(xml);
  assert.ok(argsMatch, "ProgramArguments array missing");
  const args = [...argsMatch[1].matchAll(/<string>([^<]+)<\/string>/g)].map((m) => m[1]);
  assert.equal(args[0], "/bin/bash");
  assert.match(args[1], /^\/Users\//);
  assert.match(args[1], /\/ego-consumer-daily\.sh$/);
  assert.ok(!args[1].includes("$HOME"), "arg must be absolute, not an env expansion");

  const out = /<key>StandardOutPath<\/key>\s*<string>([^<]+)<\/string>/.exec(xml)?.[1];
  const err = /<key>StandardErrorPath<\/key>\s*<string>([^<]+)<\/string>/.exec(xml)?.[1];
  assert.match(out, /\/consumer-out\.log$/);
  assert.match(err, /\/consumer-err\.log$/);
});

test("consumer shell sources cf.env, guards creds, passes exit code, includes ego-browser PATH", () => {
  const shell = read("ego-consumer-daily.sh");
  assert.match(shell, /set -a/);
  assert.match(shell, /\. "\$HOME\/\.hotlens\/cf\.env"/);
  assert.match(shell, /set \+a/);
  assert.match(shell, /node "\$HOME\/\.hotlens\/ego-consumer\.mjs" --once/);
  assert.match(shell, /\$HOME\/\.local\/bin/);
  // 凭证缺失必须显式退出 2，不发起请求。
  for (const varName of ["HOTLENS_POLL_SECRET", "HOTLENS_INGEST_URL", "HOTLENS_INGEST_SECRET"]) {
    assert.match(shell, new RegExp(`HOTLENS_POLL_SECRET|HOTLENS_INGEST_URL|HOTLENS_INGEST_SECRET`));
    assert.ok(shell.includes(varName), `shell must guard ${varName}`);
  }
  // 不得携带任何样例 secret 值。
  assert.doesNotMatch(shell, /sk-[A-Za-z0-9]/);
  assert.doesNotMatch(shell, /Bearer\s+\S+/);
});

test(".env.example declares consumer variables as empty placeholders, no sample secret", () => {
  const env = readFileSync(join(import.meta.dirname, "..", ".env.example"), "utf8");
  for (const varName of ["HOTLENS_POLL_SECRET", "HOTLENS_INGEST_URL", "HOTLENS_INGEST_SECRET"]) {
    assert.match(env, new RegExp(`^${varName}=`, "m"));
  }
  assert.doesNotMatch(env, /HOTLENS_POLL_SECRET=sk-/);
  assert.doesNotMatch(env, /Bearer\s+\S+/);
});

test("install.sh copies consumer closure and leaves existing four tasks intact", () => {
  const install = read("install.sh");
  // 新增消费者运行时副本。
  for (const rel of ["ego-consumer.mjs", "ego/consumer-fetch.js", "ego-consumer-daily.sh"]) {
    assert.ok(install.includes(rel), `install.sh must sync ${rel}`);
  }
  // 既有四个任务同步清单仍在。
  for (const rel of ["rebang-daily.sh", "watchlist-daily.sh", "webhook-daily.sh", "rebang-fetch.mjs"]) {
    assert.ok(install.includes(rel), `existing task ${rel} sync must remain`);
  }
  // 卸载只给注释/手册命令，脚本本体不执行 bootout/bootstrap。
  assert.match(install, /launchctl bootout/);
  assert.doesNotMatch(install, /^\s*launchctl (bootstrap|load)\b/m);
});

test("reinstalling the daily brief keeps the existing read-only API source", () => {
  const archive = read("install-archive-cron.sh");
  assert.match(archive, /dist\/archive\/cli\.js<\/string>\s*<string>--from-api<\/string>/);
});
