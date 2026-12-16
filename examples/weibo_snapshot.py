"""Print up to 20 scheduled Weibo rankings as JSON Lines. Python 3.10+, no key."""
import json
import sys
from datetime import date, datetime, timedelta, timezone
from urllib.request import Request, urlopen

BASE = "https://api.hotlens.ai"
BOARD = "KqndgxeLl9"
PATH = f"/v1/boards/{BOARD}?limit=20"


def read(path):
    request = Request(BASE + path, headers={"User-Agent": "HotLens-Weibo-Example/1.0"})
    with urlopen(request, timeout=8) as response:
        return json.load(response)


def translations(stamp):
    """Treat the English edition as optional. Duplicate matches are ambiguous."""
    matches = {}
    try:
        day = read("/brief")
        edition = date.fromisoformat(day["date"]).isoformat()
        for board in day["boards"]:
            if board["platform"] != "weibo":
                continue
            for item in board["items"]:
                if item.get("source_fetched_at") != stamp or type(item.get("rank")) is not int:
                    continue
                key = (item["rank"], item["title"], item["url"])
                if key in matches:
                    matches[key] = {}
                    continue
                matches[key] = {}
                title = item.get("title_en")
                if isinstance(title, str) and title.strip():
                    matches[key] = {"title_en": title, "brief_url": f"{BASE}/brief/{edition}"}
                    for field in ("story_url", "correction"):
                        if field in item:
                            matches[key][field] = item[field]
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return {}
    return matches


def snapshot(now=None):
    board = read(PATH)["data"]
    if board["hashid"] != BOARD or board["stale"] is not False or board["degraded"] is not False:
        raise ValueError("unusable board")
    stamp = board["source_fetched_at"]
    if not isinstance(stamp, str):
        raise ValueError("unknown capture time")
    captured = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    if captured.tzinfo is None or not timedelta() <= (now or datetime.now(timezone.utc)) - captured <= timedelta(hours=26):
        raise ValueError("unknown or out-of-window capture time")

    rows = []
    for item in board["items"][:20]:
        rank, title, url = item["rank"], item["title"], item["url"]
        if (type(rank) is not int or rank < 1 or not isinstance(title, str) or not title.strip()
                or not isinstance(url, str) or not url.startswith("https://s.weibo.com/")):
            raise ValueError("invalid ranking")
        rows.append(dict(platform="weibo", rank=rank, title=title, url=url, extra=item.get("extra"),
                         source_fetched_at=stamp, board_url=BASE + PATH))
    if not rows:
        raise ValueError("empty board")
    english = translations(stamp)
    for row in rows:
        row.update(english.get((row["rank"], row["title"], row["url"]), {}))
    return rows


if __name__ == "__main__":
    try:
        results = snapshot()
    except (OSError, ValueError, KeyError, TypeError) as exc:
        sys.exit(f"No usable Weibo snapshot ({exc}). Try again later.")
    for result in results:
        print(json.dumps(result, ensure_ascii=False))
