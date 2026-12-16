import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from examples import weibo_snapshot as weibo

NOW = datetime(2026, 12, 14, 1, 30, tzinfo=timezone.utc)
STAMP = "2026-12-13T14:00:00Z"
ROW = dict(rank=1, title="微博热搜", url="https://s.weibo.com/weibo?q=test", extra="60万")
BOARD = dict(hashid="KqndgxeLl9", source_fetched_at=STAMP, stale=False,
             degraded=False, items=[ROW])
EN = dict(**ROW, source_fetched_at=STAMP, title_en="Weibo Hot Search",
          correction={"date": "2026-12-14", "note": "Updated."},
          story_url="https://hotlens.ai/?brief=2026-12-14&board=weibo&story=x#story")


def edition(*items):
    return dict(date="2026-12-14", boards=[dict(platform="weibo", items=list(items))])


class WeiboTest(unittest.TestCase):
    def read(self, brief, **changes):
        with patch.object(weibo, "read", side_effect=[{"data": {**BOARD, **changes}}, brief]):
            return weibo.snapshot(NOW)

    def test_next_morning(self):
        row, = self.read(edition(EN))
        self.assertEqual(row["source_fetched_at"], STAMP)
        self.assertEqual(row["extra"], "60万")
        self.assertEqual(row["title_en"], EN["title_en"])
        self.assertEqual(row["story_url"], EN["story_url"])
        self.assertEqual(row["correction"], EN["correction"])
        self.assertEqual(row["brief_url"], "https://api.hotlens.ai/brief/2026-12-14")

    def test_unmatched_or_ambiguous(self):
        for brief in [TimeoutError(), {}, edition(EN, EN), {"boards": [], "date": "invalid"},
                      *(edition({**EN, key: value}) for key, value in
                        [("title", "同名"), ("rank", 2), ("url", "https://s.weibo.com/b"),
                         ("source_fetched_at", None), ("source_fetched_at", "2026-12-13T14:01:00Z")])]:
            row, = self.read(brief)
            self.assertEqual(row["title"], ROW["title"])
            self.assertNotIn("title_en", row)
            self.assertNotIn("story_url", row)

    def test_unusable_board(self):
        for change in [dict(stale=True), dict(degraded=True), dict(hashid="other"),
                       dict(items=[{**ROW, "url": "https://s.weibo.com.evil.invalid/"}]),
                       *(dict(source_fetched_at=x) for x in [None, STAMP[:-1],
                         "2026-12-12T14:00:00Z", "2026-12-14T02:00:00Z"])]:
            with self.assertRaises(ValueError):
                self.read(edition(EN), **change)
