import io
import json
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from datetime import datetime, timezone
from http.client import IncompleteRead
from unittest.mock import patch

from examples import weibo_snapshot as weibo

NOW = datetime(2026, 12, 14, 1, 30, tzinfo=timezone.utc)
STAMP = "2026-12-13T14:00:00Z"
ROW = dict(rank=1, title="微博热搜", url="https://s.weibo.com/weibo?q=test", extra="60万")
BOARD = dict(hashid="KqndgxeLl9", source_fetched_at=STAMP, stale=False,
             degraded=False, items=[ROW])
GENERATED = "2026-12-14T01:10:00.000Z"
EN = dict(**ROW, gloss="An explanation.", source_fetched_at=STAMP, title_en="Weibo Hot Search",
          correction={"date": "2026-12-14", "note": "Updated."},
          story_url="https://hotlens.ai/?brief=2026-12-14&board=weibo&story=x#story")


def edition(*items):
    return dict(date="2026-12-14", generated_at=GENERATED, boards=[dict(platform="weibo", items=list(items))])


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
        self.assertEqual(row["generated_at"], GENERATED)
        self.assertEqual(row["gloss"], EN["gloss"])
        self.assertEqual(row["story_json_url"], "https://api.hotlens.ai/brief/2026-12-14/weibo/x")

    def test_invalid_generation_only_removes_english(self):
        for stamp in [None, "2026-12-13T13:59:59Z", "2026-12-14T01:31:00Z", GENERATED[:-1]]:
            with self.subTest(stamp=stamp):
                row, = self.read({**edition(EN), "generated_at": stamp})
                self.assertEqual(row["title"], ROW["title"])
                self.assertNotIn("title_en", row)

    def test_invalid_story_links_keep_edition_citation(self):
        for old, new in [("weibo", "zhihu"), ("2026-12-14", "2026-12-13"),
                         ("hotlens.ai", "example.org"), ("=x#", "=../#")]:
            row, = self.read(edition({**EN, "story_url": EN["story_url"].replace(old, new)}))
            self.assertNotIn("story_json_url", row)
            self.assertNotIn("story_url", row)
            self.assertEqual(row["brief_url"], "https://api.hotlens.ai/brief/2026-12-14")

    def test_unmatched_or_ambiguous(self):
        for brief in [TimeoutError(), IncompleteRead(b""), {}, edition(EN, EN), {"boards": [], "date": "invalid"},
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

    def test_ambiguous_ranks_preserve_previous_export(self):
        with TemporaryDirectory() as folder:
            out = Path(folder) / "weibo.jsonl"
            for ranks in ([1, 1], [2, 1]):
                with self.subTest(ranks=ranks):
                    out.write_bytes(b"previous\n")
                    items = [{**ROW, "rank": rank, "title": str(i)} for i, rank in enumerate(ranks)]
                    with patch.object(weibo, "read", side_effect=[
                        {"data": {**BOARD, "items": items}}, edition(EN)
                    ]), patch.object(weibo, "datetime", wraps=datetime) as clock:
                        clock.now.return_value = NOW
                        with self.assertRaises(SystemExit):
                            weibo.main(["--output", str(out)])
                    self.assertEqual(out.read_bytes(), b"previous\n")

    def test_export_keeps_last_file_on_failure(self):
        with TemporaryDirectory() as folder:
            out = Path(folder) / "weibo.jsonl"
            out.write_bytes(b"previous\n")
            for error in (TimeoutError(), ValueError("stale")):
                with patch.object(weibo, "snapshot", side_effect=error), self.assertRaises(SystemExit):
                    weibo.main(["--output", str(out)])
                self.assertEqual(out.read_bytes(), b"previous\n")
            with patch.object(weibo, "snapshot", return_value=[ROW]), \
                    patch.object(Path, "replace", side_effect=PermissionError()), self.assertRaises(SystemExit):
                weibo.main(["--output", str(out)])
            self.assertEqual(out.read_bytes(), b"previous\n")
            self.assertEqual(list(Path(folder).iterdir()), [out])

    def test_export_utf8_matches_stdout(self):
        with TemporaryDirectory() as folder, patch.object(weibo, "snapshot", return_value=[ROW, EN]):
            out = Path(folder) / "weibo.jsonl"
            out.write_bytes(b"previous\n")
            stdout = io.StringIO()
            with redirect_stdout(stdout):
                weibo.main(["--output", str(out)])
                self.assertEqual(stdout.getvalue(), "")
                weibo.main([])
            text = out.read_text(encoding="utf-8")
            self.assertEqual(text, stdout.getvalue())
            self.assertIn(ROW["title"], text)
            self.assertEqual([json.loads(line) for line in text.splitlines()], [ROW, EN])
