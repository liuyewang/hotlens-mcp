# HotLens Public API 接入示例补充

> 从根 `README.md` 的 Public API 一节剪出的扩展示例（2026-12-26），内容未改写；快速上手与常用示例见根 `README.md`。

### Did a ranking appear twice, or was it measured twice?

The [December 11](https://api.hotlens.ai/brief/2026-12-11) and [December 12](https://api.hotlens.ai/brief/2026-12-12) editions both used the Bilibili capture from `2026-12-10T14:00:27.021Z`. Their 40 entries represent **20 distinct ranking observations**. Two publication dates alone cannot establish that a video held its position overnight.

For Python analyses, pass the decoded brief objects to this function. It keeps the edition dates for each observation. Save the original briefs too, since the English wording can vary between editions.

```python
def group_observations(briefs):
    observations, unknown = {}, []
    for brief in briefs:
        for board in brief["boards"]:
            for item in board["items"]:
                stamp = item.get("source_fetched_at")
                if not stamp:
                    unknown.append((brief["date"], board["platform"], item))
                    continue
                key = (board["platform"], stamp, item["rank"], item["title"], item["url"])
                observations.setdefault(key, set()).add(brief["date"])
    return observations, unknown
```

Count distinct `(platform, stamp)` pairs for board captures. Keep unknown times separate. The brief selects stories from each board, so missing entries cannot establish when a topic dropped out of the full ranking.

### Which Douyin videos appeared again the next day?

[Expand any pair of dates](https://hotlens.ai/douyin-rankings-dec-2026#next-day) to see the starting ranks and the original videos. Across eight consecutive-day comparisons, 40 of 160 starting slots had a match in the next edition. Those matches involved 33 distinct videos. December 14 and 16 share four videos, but the missing December 15 edition rules out a next-day comparison.

Run [the SQL query](https://github.com/liuyewang/hotlens-mcp/blob/main/examples/douyin-next-day.sql) from the repository root with DuckDB. It reads the local CSV. The last row combines the eight pairs.

```sh
duckdb :memory: < examples/douyin-next-day.sql
```

### Import Douyin rankings into SUGAR

[SUGAR’s file importer](https://github.com/FL2744/SUGAR/blob/8c526b0e833b50300155283fbf673f639b87eb7c/docs/importer-interface.md) merges posts with the same platform and video ID. To preserve repeat appearances, export the whole date range in one file. Run this from the HotLens checkout with a new output filename.

```sh
node examples/douyin-history.mjs 2026-12-06 2026-12-16 --sugar > douyin.jsonl
```

Check stderr for missing dates. If an entry lacks its original title or capture time, the export stops. Use the default JSON output to inspect those entries. The command never submits data to SUGAR.

For separate date ranges, merge the original HotLens exports **before importing**. Simply concatenating files can silently drop rankings even in strict mode. This offline command takes two or more files and writes to a new filename you choose.

```sh
node examples/douyin-history.mjs --merge-sugar week1.jsonl week2.jsonl > combined.jsonl
```

Identical overlapping editions count once. If an edition differs, including a change to a correction, the command stops and names the date. Refresh the affected exports before retrying. Keep the original files and check that the command succeeds before importing the output.

In a Python environment with SUGAR available, check the file locally before saving anything to a research project.

```python
from pathlib import Path
from sugar_core.importers import ImportSpec, import_external_records

result = import_external_records(Path("douyin.jsonl"), ImportSpec(source_system="hotlens", strict=True))
if result.duplicate_rows:
    raise ValueError("Repeated video IDs. Merge the original HotLens exports first.")
print("Videos", result.accepted_rows, "duplicates", result.duplicate_rows)
print("Rankings", sum(len(r.raw_stats["observations"]) for r in result.records))
```

The December example has 152 videos and 199 rankings. Each record describes the last capture for one video. Read `raw_stats.observations` for earlier ranks, capture times, raw metric labels, links and any translation corrections. A post count or flattened research view can hide repeat appearances. Video publication times and authors are unknown. Keep the JSONL file for analysis across editions.

### Read a sourced headline in Python

This prints the first entry on each covered board. Keep any correction with the English text. The original URL may lead to changing search results, so cite the dated HotLens record alongside it.

For a deadline, save the response and its retrieval time. `source_fetched_at` dates the ranking. `generated_at` and RSS `pubDate` date the English edition. Neither establishes when the response first became available. Check the edition date before using the latest endpoint in a morning report.

Use a descriptive application name in the request headers. The default Python client received HTTP 403 in our test. Treat a failed request as unavailable data.

```python
import json
from datetime import datetime, timezone
from urllib.request import Request, urlopen

request = Request("https://api.hotlens.ai/brief", headers={
    "Accept": "application/json",
    "User-Agent": "HotLens-README-Example/1.0",
})
with urlopen(request, timeout=10) as response:
    brief = json.load(response)

print("Retrieved", datetime.now(timezone.utc).isoformat())
print("Edition", brief["date"], "generated", brief["generated_at"])
edition_url = "https://api.hotlens.ai/brief/" + brief["date"]
for board in brief["boards"]:
    for item in board["items"][:1]:
        print(board["platform_en"], "rank", item["rank"])
        print("HotLens AI translation:", item["title_en"])
        if correction := item.get("correction"):
            print("Correction", correction["date"], correction["note"])
        print(item["title"], item["url"])
        print("Board captured", item.get("source_fetched_at") or "unknown")
        if item.get("story_url"):
            print("Read", item["story_url"])
        print("Verify", item.get("story_json_url") or edition_url)
```

To follow new editions in a reader, subscribe to [the RSS feed](https://api.hotlens.ai/brief.xml). Each entry previews one headline per covered board. Its title highlights the first available story. The dated link identifies the full edition. For readers that filter by title, choose [headlines by board](https://api.hotlens.ai/headlines.xml) instead. This sends the same selections as separate entries, each linking to its board in that edition.

RSS publication dates refer to the edition. The board feed shows the capture time in UTC and a dated JSON link above the preview. The daily feed lists capture times below the previews. Check both feeds for dated corrections, including changes to entries outside the preview. A reader may truncate the description or keep an older copy. Open the dated JSON to check the current wording before quoting it.

### Filter bilingual headlines in n8n

[Download the manual workflow](https://raw.githubusercontent.com/liuyewang/hotlens-mcp/main/examples/bilingual-headlines.n8n.json) and import the JSON file into n8n. Inspect the three nodes, then select **Execute Workflow**. It reads one public edition without credentials, a schedule or a model call.

The sample finds [Bilibili #3 on December 16, 2026](https://hotlens.ai/?brief=2026-12-16&board=bilibili&story=5wxm7rpsorkf#story) by matching `Anastasya` or `安娜丝塔夏`. An RSS title covers only one headline per board, and its description can mention other stories in corrections. This workflow searches only the Chinese and English headline fields. Each match keeps the original link and any correction. No matches produce no rows.

Edit `terms` in **Match bilingual headlines**. For the latest available edition, change the request path to `/brief` and check its date. Use `source_fetched_at` for the ranking time (null means unknown). Two editions can reuse one capture.

### Follow the brief in TrendRadar

If you already use [TrendRadar](https://github.com/sansan0/TrendRadar), enable RSS and append this item under `rss.feeds` in [config/config.yaml](https://github.com/sansan0/TrendRadar/blob/c4dd6063814018585399bcbc3d1a3d06c02bc7aa/config/config.yaml). Keep your existing feeds and match their indentation.

```yaml
    - id: "hotlens"
      name: "HotLens"
      url: "https://api.hotlens.ai/headlines.xml"
```

After the next fetch, try the title keyword `Douyin`. The [keyword filter](https://github.com/sansan0/TrendRadar/blob/c4dd6063814018585399bcbc3d1a3d06c02bc7aa/trendradar/core/analyzer.py#L598) reads titles only. The [MCP search_rss tool](https://github.com/sansan0/TrendRadar/blob/c4dd6063814018585399bcbc3d1a3d06c02bc7aa/mcp_server/services/data_service.py#L756) also searches summaries, including the original Chinese. If you already subscribe to the daily brief, replace its URL to avoid duplicate stories.

HotLens supplies English titles. Check TrendRadar’s translation and AI analysis settings before running it. Its own model calls may cost money or translate the headlines again. TrendRadar’s [parser](https://github.com/sansan0/TrendRadar/blob/c4dd6063814018585399bcbc3d1a3d06c02bc7aa/trendradar/crawler/rss/parser.py) limits summaries to 500 characters by default. A missing keyword can simply mean the preview ended early. For full coverage of the selected stories, use the [brief JSON](https://api.hotlens.ai/brief).

---
