#!/bin/bash
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
# 项目 .env 的位置。换机器或换目录时导出 HOTLENS_PROJECT 覆盖即可。
ENVF="${HOTLENS_PROJECT:-$HOME/Documents/ChatGPT/热榜2英文MCP}/.env"
# launchd 进程没有 ~/Documents 的 TCC 权限，直接 grep 项目 .env 会报
# "Operation not permitted"，token 静默变空串，下游就是 401。所以定时任务
# 优先读 ~/.hotlens/cf.env（chmod 600 的副本）；那份不存在时才回退到项目 .env。
if [ -r "$HOME/.hotlens/cf.env" ]; then
  set -a
  . "$HOME/.hotlens/cf.env"
  set +a
else
  export CF_TOKEN=$(sed -n 's/^CLOUDFLARE_API_TOKEN=//p' "$ENVF" | head -1 | tr -d '"' | tr -d '\r\n')
fi
LOG=~/.hotlens/rebang/cron.log
mkdir -p ~/.hotlens/rebang
echo "=== $(date '+%F %T') ===" >> "$LOG"
node ~/.hotlens/rebang-fetch.mjs "$@" >> "$LOG" 2>&1
code=$?
echo "exit=$code" >> "$LOG"
exit "$code"
