#!/bin/bash
# 从 R2 不可变投递记录补建最近 7 个 UTC 日的聚合账本。
# R2 delivery 保留 7 天，因此 Mac 漏跑后可在同一保留窗口内自动补齐。
# 历史 wh:stats:* KV 键只读保留，并由 /wh/stats 明确标记为 legacy。

set -u
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
RUNTIME="$HOME/.hotlens"
mkdir -p "$RUNTIME"

if [ ! -r "$RUNTIME/cf.env" ]; then
  echo "[$(date -u +%FT%TZ)] missing $RUNTIME/cf.env" >> "$RUNTIME/webhook-daily.err"
  exit 1
fi
set -a
. "$RUNTIME/cf.env"
set +a

node "$RUNTIME/webhook-stats.mjs" >> "$RUNTIME/webhook-daily.log" 2>&1
stats_code=$?

# 候选扫描仅作历史辅助：新账本只包含已注册且成功存储的投递，未注册推送
# 不再进入公开账本，避免官方测试节点继续扣费。
node "$RUNTIME/watchlist-candidates.mjs" >> "$RUNTIME/watchlist-candidates.log" 2>&1 || \
  echo "[$(date -u +%FT%TZ)] candidates scan failed" >> "$RUNTIME/webhook-daily.err"

exit "$stats_code"
