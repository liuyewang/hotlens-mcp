#!/bin/bash
# 把 ops/ 里的运维脚本同步到运行时目录（默认 ~/.hotlens）。
#
# 为什么是复制而不是软链：项目在 ~/Documents 下，属 macOS TCC 保护目录，
# launchd 拉起的进程读不到（踩过一次，token 静默变空串，下游全 401）。
# 所以运行时必须有一份在 ~/.hotlens 的真实副本。
#
# 用法：
#   ops/install.sh          # 同步并显示差异
#   ops/install.sh --dry    # 只看差异，不写
set -euo pipefail

OPS_DIR="$(cd "$(dirname "$0")" && pwd)"
RUNTIME="${HOTLENS_HOME:-$HOME/.hotlens}"
DRY=0
[ "${1:-}" = "--dry" ] && DRY=1

mkdir -p "$RUNTIME/ego" "$RUNTIME/lib" "$RUNTIME/consumer"
echo "源:  $OPS_DIR"
echo "目标: $RUNTIME"
echo ""

sync_one() {
  local rel="$1"
  local src="$OPS_DIR/$rel"
  local dst="$RUNTIME/$rel"
  if [ ! -f "$src" ]; then
    echo "  跳过（源不存在）: $rel"
    return
  fi
  if [ -f "$dst" ] && cmp -s "$src" "$dst"; then
    echo "  一致: $rel"
    return
  fi
  if [ "$DRY" -eq 1 ]; then
    echo "  会更新: $rel"
    diff -u "$dst" "$src" 2>/dev/null | head -20 || true
    return
  fi
  [ -f "$dst" ] && cp "$dst" "$dst.bak"
  cp "$src" "$dst"
  echo "  已更新: $rel"
}

for f in snapshot-watchlist.mjs rebang-fetch.mjs rebuild-index.mjs \
         link-rebang-index.mjs watchlist-candidates.mjs webhook-stats.mjs watchlist.json; do
  sync_one "$f"
done
for f in rebang-daily.sh watchlist-daily.sh webhook-daily.sh; do
  sync_one "$f"
  [ "$DRY" -eq 0 ] && chmod +x "$RUNTIME/$f"
done
sync_one "lib/ego-page.mjs"
sync_one "ego/fetch-rebang.js"
sync_one "ego/consumer-fetch.js"
sync_one "ego/rebang-targets.json"
sync_one "lib/snapshot-contract.mjs"
sync_one "lib/publish-snapshot.mjs"
sync_one "lib/xhs-item.mjs"

# Mac 消费者（Task 5/6）：运行时副本 + 入口 shell。
sync_one "ego-consumer.mjs"
sync_one "ego-consumer-daily.sh"
[ "$DRY" -eq 0 ] && chmod +x "$RUNTIME/ego-consumer-daily.sh"

# 卸载（手动执行，本脚本不自动 bootout/bootstrap）：
#   launchctl bootout gui/$(id -u)/ai.hotlens.ego-consumer
#   rm -f "$HOME/Library/LaunchAgents/ai.hotlens.ego-consumer.plist"

echo ""
if [ "$DRY" -eq 0 ]; then
  echo "完成。验证定时任务仍可用："
  echo "  launchctl list | grep hotlens"
  echo "  tail -20 $RUNTIME/watchlist-cron.log"
else
  echo "（dry run，未写入）"
fi
