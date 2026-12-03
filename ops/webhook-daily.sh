#!/bin/bash
# 每日归档 webhook 推送统计。
#
# 为什么要补查 7 天：Mac 可能整夜关机，launchd 会错过触发时刻。补查让漏跑
# 的那天在下次运行时自动补上，不用人工干预。
#
# 输出是 JSONL，一行一次运行、一行一个日期，便于后续统计时按 date 取最新。

set -u
OUT="$HOME/.hotlens/webhook-daily.jsonl"
mkdir -p "$HOME/.hotlens"
touch "$OUT"

for i in 0 1 2 3 4 5 6; do
  D=$(date -v-"${i}"d +%Y-%m-%d)
  R=$(curl -s -m 25 "https://api.hotlens.ai/wh/stats?date=${D}" 2>/dev/null)
  # curl 失败或返回非 JSON 就跳过，不往归档里塞垃圾
  case "$R" in
    \{*) printf '{"recorded_at":"%s","payload":%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$R" >> "$OUT" ;;
    *)  echo "[$(date -u +%FT%TZ)] skip ${D}: empty or non-JSON response" >> "$HOME/.hotlens/webhook-daily.err" ;;
  esac
  sleep 1
done

# 顺带记下"推来了但还没收录"的榜。只累积、不改 watchlist：上游按变化推送，
# 一个榜可能几天才动一次，看到几个新名字就改榜单等于把"暂时安静"当成"已下线"。
# 攒够了再由人决定收不收，清单在 ~/.hotlens/watchlist-candidates.json。
node "$HOME/.hotlens/watchlist-candidates.mjs" >> "$HOME/.hotlens/watchlist-candidates.log" 2>&1 ||   echo "[$(date -u +%FT%TZ)] candidates scan failed" >> "$HOME/.hotlens/webhook-daily.err"
