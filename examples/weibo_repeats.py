"""Reproduce the Dec 6–14, 2026 HotLens Weibo comparison. Python 3.10+, no key."""
from datetime import date, datetime, timedelta, timezone
import json
from urllib.request import Request, urlopen

SHANGHAI = timezone(timedelta(hours=8))  # December 2026
PHRASE = "中央经济工作会议"


def capture(day):
    request = Request(f"https://api.hotlens.ai/brief/{day}",
                      headers={"User-Agent": "HotLens-Weibo-Comparison/1.0", "Accept": "application/json"})
    with urlopen(request, timeout=15) as response:
        edition = json.load(response)
    board, = (b for b in edition["boards"] if b["platform"] == "weibo")
    rows = board["items"]
    if edition["date"] != str(day) or sorted(r["rank"] for r in rows) != list(range(1, 21)):
        raise ValueError(f"{day}: expected the dated top 20")
    stamp, = {r["source_fetched_at"] for r in rows}
    captured = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    if captured.tzinfo is None or captured.astimezone(SHANGHAI).date() != day - timedelta(days=1):
        raise ValueError(f"{day}: expected a capture from the preceding day in Shanghai")
    by_term = {(r["title"], r["url"]): r["rank"] for r in rows}
    if len(by_term) != 20:
        raise ValueError(f"{day}: ambiguous term and URL")
    return by_term


def main():
    # Require every edition before comparing. Never bridge a missing day.
    days = [date(2026, 12, n) for n in range(6, 15)]
    boards = {day: capture(day) for day in days}
    matches = 0
    for first, second in zip(days, days[1:]):
        a, b = boards[first], boards[second]
        for key in sorted(a.keys() & b.keys()):
            matches += 1
            print(first, second, key[0], a[key], b[key])
    print("Exact next-day matches:", matches, "of", 20 * (len(days) - 1))
    for day, board in boards.items():
        for (title, _), rank in board.items():
            if PHRASE in title:
                print(day, rank, title)


if __name__ == "__main__":
    main()
