"""Print up to 20 scheduled Weibo rankings as JSON Lines. Python 3.10+, no key."""
import argparse
import json
import re
import sys
from datetime import date, datetime, timedelta, timezone
from http.client import HTTPException
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import Request, urlopen

BASE = "https://api.hotlens.ai"
BOARD = "KqndgxeLl9"
PATH = f"/v1/boards/{BOARD}?limit=20"


def read(path):
    request = Request(BASE + path, headers={"User-Agent": "HotLens-Weibo-Example/1.0"})
    with urlopen(request, timeout=8) as response:
        return json.load(response)


def translations(stamp, captured, now):
    """Treat the English edition as optional. Duplicate matches are ambiguous."""
    matches = {}
    try:
        day = read("/brief")
        edition = date.fromisoformat(day["date"]).isoformat()
        generated = datetime.fromisoformat(day["generated_at"].replace("Z", "+00:00"))
        if generated.tzinfo is None or not captured <= generated <= now:
            return {}
        prefix = f"https://hotlens.ai/?brief={edition}&board=weibo&story="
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
                    matches[key] = dict(title_en=title, brief_url=f"{BASE}/brief/{edition}",
                                        generated_at=day["generated_at"])
                    link = item.get("story_url")
                    if isinstance(link, str) and link.startswith(prefix):
                        story = re.fullmatch(r"([a-z0-9]{1,13})#story", link[len(prefix):])
                        if story:
                            matches[key]["story_url"] = link
                            matches[key]["story_json_url"] = f"{BASE}/brief/{edition}/weibo/{story[1]}"
                    for field in ("gloss", "correction"):
                        if field in item:
                            matches[key][field] = item[field]
    except (HTTPException, OSError, ValueError, KeyError, TypeError, AttributeError):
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
    now = now or datetime.now(timezone.utc)
    if captured.tzinfo is None or not timedelta() <= now - captured <= timedelta(hours=26):
        raise ValueError("unknown or out-of-window capture time")

    rows = []
    for item in board["items"][:20]:
        rank, title, url = item["rank"], item["title"], item["url"]
        if (type(rank) is not int or rank < 1 or not isinstance(title, str) or not title.strip()
                or not isinstance(url, str) or not url.startswith("https://s.weibo.com/")):
            raise ValueError("invalid ranking")
        if rows and rank <= rows[-1]["rank"]:
            raise ValueError("duplicate or out-of-order rank")
        rows.append(dict(platform="weibo", rank=rank, title=title, url=url, extra=item.get("extra"),
                         source_fetched_at=stamp, board_url=BASE + PATH))
    if not rows:
        raise ValueError("empty board")
    english = translations(stamp, captured, now)
    for row in rows:
        row.update(english.get((row["rank"], row["title"], row["url"]), {}))
    return rows


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="Replace this JSONL file on success (default: stdout)")
    target = parser.parse_args(argv).output
    try:
        text = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in snapshot())
    except (HTTPException, OSError, ValueError, KeyError, TypeError) as exc:
        sys.exit(f"No usable Weibo snapshot ({exc}). Try again later.")
    if target is None:
        sys.stdout.write(text)
        return

    # Same filesystem, so readers never see a partially written snapshot.
    try:
        f = NamedTemporaryFile(mode="w", encoding="utf-8", dir=target.parent, delete=False)
        temp = Path(f.name)
        try:
            with f:
                f.write(text)
            temp.replace(target)
        finally:
            temp.unlink(missing_ok=True)
    except OSError as exc:
        sys.exit(f"Could not save Weibo snapshot ({exc}).")


if __name__ == "__main__":
    main()
