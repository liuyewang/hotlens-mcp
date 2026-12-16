import io
import json
import unittest
from datetime import date
from unittest.mock import patch

from examples import weibo_repeats as example


class RepeatsTest(unittest.TestCase):
    def test_require_one_previous_day_capture_and_complete_ranks(self):
        day = date(2026, 12, 12)
        rows = [dict(rank=i, title=str(i), url="https://s.weibo.com/", source_fetched_at="2026-12-11T14:00:00Z")
                for i in range(1, 21)]

        def load(items):
            payload = dict(date=str(day), boards=[dict(platform="weibo", items=items)])
            stream = io.BytesIO(json.dumps(payload).encode())
            with patch.object(example, "urlopen", return_value=stream):
                return example.capture(day)

        self.assertEqual(len(load(rows)), 20)
        for invalid in [rows[:-1], rows[1:] + [rows[1]],
                        [dict(r, source_fetched_at="2026-12-10T14:00:00Z") for r in rows],
                        [dict(rows[0], source_fetched_at="2026-12-11T14:01:00Z"), *rows[1:]],
                        [dict(rows[0], title="2"), *rows[1:]]]:
            with self.assertRaises(ValueError):
                load(invalid)
