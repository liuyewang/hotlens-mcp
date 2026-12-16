"""Opt-in example for trend-pulse 2.1.0. Run from the checkout with python -m examples.trend_pulse_weibo."""
import asyncio
import json
import os

from trend_pulse.aggregator import TrendAggregator
from trend_pulse.plugins.base import PluginSource
from trend_pulse.sources.base import TrendItem

from .weibo_snapshot import snapshot


class HotLensWeibo(PluginSource):
    name = "hotlens_weibo"
    description = "Scheduled Weibo Hot Search snapshot with optional English"
    category = "social"
    frequency = "daily"

    async def fetch_trending(self, geo="", count=20):
        if count <= 0:
            return []
        rows = await asyncio.to_thread(snapshot)
        return [
            TrendItem(keyword=row["title"], source=self.name, url=row["url"],
                      score=float(max(0, 101 - row["rank"])), traffic=row["extra"] or "",
                      metadata={**row, "score_basis": "rank only"})
            for row in rows[:count]
        ]


async def main():
    aggregator = TrendAggregator(sources=[HotLensWeibo], include_plugins=False)
    result = await aggregator.trending(count=20, save=False)
    if result["sources_error"] or not result["merged"]:
        raise SystemExit("No usable Weibo snapshot. Check availability and capture time.")
    for item in result["merged"]:
        print(json.dumps(item, ensure_ascii=False))


if __name__ == "__main__":
    # Even with save=False, 2.1.0 reads existing scores using local import times.
    # Keep this standalone process independent of the user's trend history.
    os.environ["TREND_PULSE_DB"] = ":memory:"
    asyncio.run(main())
