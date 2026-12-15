#!/bin/bash
# Mac 消费者 launchd 入口：source 本机 0600 凭证 → 校验 → 跑一次消费者。
#
# 退出码透传给 launchd：凭证缺失退出 2；消费者自身退出码原样返回。
# launchd 进程读不到 ~/Documents 下项目 .env（TCC），配置以 ~/.hotlens/cf.env 为准。
set -euo pipefail

export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"

set -a
# shellcheck source=/dev/null
. "$HOME/.hotlens/cf.env"
set +a

missing=0
for varName in HOTLENS_POLL_SECRET HOTLENS_INGEST_URL HOTLENS_INGEST_SECRET; do
  if [ -z "${!varName:-}" ]; then
    echo "[ego-consumer] missing credential: $varName" >&2
    missing=1
  fi
done
if [ "$missing" -eq 1 ]; then
  exit 2
fi

exec node "$HOME/.hotlens/ego-consumer.mjs" --once
