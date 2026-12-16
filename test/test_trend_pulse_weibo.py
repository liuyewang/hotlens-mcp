"""Optional integration test. Requires trend-pulse 2.1.0, no network access."""
import asyncio
import io
import json
import os
import runpy
import unittest
from contextlib import redirect_stdout
from importlib.util import find_spec
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch


@unittest.skipUnless(find_spec("trend_pulse"), "optional trend-pulse package missing")
class SnapshotHistoryTest(unittest.TestCase):
    def test_existing_history_does_not_turn_capture_into_a_live_trend(self):
        from trend_pulse.history import TrendDB
        from trend_pulse.sources.base import TrendItem

        async def seed():
            async with TrendDB() as db:
                await db.save_snapshot([TrendItem(keyword="示例", source="hotlens_weibo", score=75)])

        row = dict(title="示例", rank=1, url="https://s.weibo.com/weibo?q=test", extra="",
                   source_fetched_at="2026-12-16T00:00:21.397Z")
        with TemporaryDirectory() as folder, patch.dict(os.environ, TREND_PULSE_DB=str(Path(folder) / "prior.db")):
            asyncio.run(seed())
            db = Path(os.environ["TREND_PULSE_DB"])
            before = db.read_bytes()
            output = io.StringIO()
            with patch("examples.weibo_snapshot.snapshot", return_value=[row]), redirect_stdout(output):
                runpy.run_module("examples.trend_pulse_weibo", run_name="__main__")
            result = json.loads(output.getvalue())
            self.assertEqual(result["metadata"]["source_fetched_at"], row["source_fetched_at"])
            self.assertEqual(result["direction"], "")
            self.assertEqual(result["velocity"], 0)
            self.assertEqual(result["previous_score"], 0)
            self.assertEqual(db.read_bytes(), before)
