#!/bin/bash
# 每天给 watchlist 的榜拍一次快照，09:00 America/New_York。
#
# 为什么要有这个脚本而不是让 launchd 直接定时间：launchd 只认本机墙钟（北京时间），
# 不认时区。纽约 09:00 在冬天是北京 22:00（UTC-5），夏天是北京 21:00（UTC-4）。
# 所以 plist 把 21:00 和 22:00 都列上，由这里判断到底哪一个是真正的纽约 09:00，
# 另一个直接退出，不花一分钱。
#
# webhook 是实时主力，这份快照是兜底：上游推送失败时，读到的仍是当天数据而不是上个月的。

export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
# 项目 .env 的位置。换机器或换目录时导出 HOTLENS_PROJECT 覆盖即可。
ENVF="${HOTLENS_PROJECT:-$HOME/Documents/ChatGPT/热榜2英文MCP}/.env"
LOG=~/.hotlens/watchlist-cron.log

NY_HOUR=$(TZ=America/New_York date +%H)
if [ "$NY_HOUR" != "09" ]; then
  echo "=== $(date '+%F %T') 跳过：纽约时间 ${NY_HOUR} 点，不是 09 点 ===" >> "$LOG"
  exit 0
fi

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
if [ -z "${TOPHUB_KEY:-}" ]; then
  export TOPHUB_KEY=$(grep -m1 'tophub_data_key' "$ENVF" | sed 's/.*=//' | tr -d '"' | xargs)
fi

echo "=== $(date '+%F %T') 纽约 09:00 快照开始 ===" >> "$LOG"
node ~/.hotlens/snapshot-watchlist.mjs >> "$LOG" 2>&1
code=$?
echo "exit=$code" >> "$LOG"
exit "$code"
