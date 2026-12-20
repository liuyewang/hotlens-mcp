import unittest
from copy import deepcopy
from examples.citation_check import check


class CitationTest(unittest.TestCase):
    def setUp(self):
        self.path = "2026-12-17/zhihu/abc"
        self.row = dict(rank=17, title="问界", url="https://example.org/post",
                        story_json_url="https://api.hotlens.ai/brief/" + self.path,
                        source_fetched_at=None, correction={"note": "Orders only"})
        self.edition = dict(date="2026-12-17", boards=[dict(platform="zhihu", items=[self.row])])
        self.story = dict(deepcopy(self.edition), scope="story")

    def test_keeps_correction_and_unknown_time(self):
        result = check(self.path, 17, self.story, self.edition)
        self.assertEqual(result["correction"], self.row["correction"])
        self.assertIsNone(result["source_fetched_at"])

    def test_rejects_mismatch_and_ambiguity(self):
        for field, value in [("correction", None), ("title", "changed"), ("rank", 1)]:
            changed = deepcopy(self.story)
            changed["boards"][0]["items"][0][field] = value
            with self.assertRaises(ValueError):
                check(self.path, 17, changed, self.edition)
        with self.assertRaises(ValueError):
            check(self.path, 1, self.story, self.edition)
        self.edition["boards"][0]["items"].append(self.row)
        with self.assertRaises(ValueError):
            check(self.path, 17, self.story, self.edition)
