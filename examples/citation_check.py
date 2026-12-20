"""Compare a HotLens story with its dated edition and an editor's expected rank."""
import argparse
import json
import re
from urllib.request import Request, urlopen

BASE = "https://api.hotlens.ai/brief/"
PATH = re.compile(r"([0-9]{4}-[0-9]{2}-[0-9]{2})/([a-z0-9_-]{1,64})/[a-z0-9]{1,13}")


def read(path):
    with urlopen(Request(BASE + path, headers={"User-Agent": "HotLens-Citation-Check/1"}), timeout=15) as response:
        return json.load(response)


def check(path, rank, story, edition):
    date, platform = PATH.fullmatch(path).groups()
    if (story.get("scope") != "story" or story["date"] != date or edition["date"] != date
            or edition.get("scope") or len(story["boards"]) != 1):
        raise ValueError("Unexpected scope or edition")
    board, = story["boards"]
    item, = board["items"]
    if (board["platform"] != platform or item.get("story_json_url") != BASE + path
            or item["rank"] != rank or rank < 1):
        raise ValueError("Story link, platform or rank mismatch")
    source, = [b for b in edition["boards"] if b["platform"] == platform]
    match, = [row for row in source["items"] if row.get("story_json_url") == BASE + path]
    if match != item:
        raise ValueError("Records differ. Check for corrections before citing.")
    return item


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", help="date/platform/key from story_json_url")
    parser.add_argument("rank", type=int)
    args = parser.parse_args()
    parts = PATH.fullmatch(args.path)
    if not parts:
        parser.error("Expected YYYY-MM-DD/platform/key")
    item = check(args.path, args.rank, read(args.path), read(parts[1]))
    print(json.dumps(item, indent=2, ensure_ascii=False))
