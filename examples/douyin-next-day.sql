-- Run from the HotLens repository root with DuckDB in a fresh in-memory session:
-- duckdb :memory: < examples/douyin-next-day.sql
-- Source: https://hotlens.ai/douyin-rankings-dec-2026
-- SHA-256 of the CSV: cc18d7950be9893e91a5f5a6d36e3697e3321708120bcccd81048aec7296ca6d
CREATE TEMP VIEW ranks AS
SELECT edition::DATE AS edition, rank::INTEGER AS rank, video_url, captured_utc, edition_url
FROM read_csv('site/douyin-ranks-2026-12-06-to-16.csv', all_varchar = true);

-- A pair needs two consecutive editions with one observation per rank and URL.
-- Keep the full URL as text. The video ID is longer than a spreadsheet number.
CREATE TEMP VIEW complete_editions AS
SELECT edition FROM ranks
GROUP BY edition
HAVING count(*) = 20 AND count(DISTINCT video_url) = 20
   AND count(DISTINCT rank) = 20 AND min(rank) = 1 AND max(rank) = 20
   AND count(captured_utc) = 20 AND count(DISTINCT captured_utc) = 1;

CREATE TEMP VIEW comparisons AS
SELECT a.edition, a.rank, a.video_url, a.captured_utc, a.edition_url,
       b.rank AS next_rank, b.captured_utc AS next_capture, b.edition_url AS next_link
FROM ranks a
JOIN complete_editions first_day ON first_day.edition = a.edition
JOIN complete_editions second_day ON second_day.edition = a.edition + 1
LEFT JOIN ranks b ON b.edition = second_day.edition AND b.video_url = a.video_url;

-- Null next_rank means absent from the next sample. A video can match on several days.
SELECT edition, count(*) AS starting_rows, count(next_rank) AS matches,
       count(DISTINCT video_url) FILTER (WHERE next_rank IS NOT NULL) AS videos_matched,
       count(*) FILTER (WHERE next_rank < rank) AS moved_up,
       count(*) FILTER (WHERE next_rank = rank) AS unchanged,
       count(*) FILTER (WHERE next_rank > rank) AS moved_down
FROM comparisons
GROUP BY ROLLUP(edition)
ORDER BY edition NULLS LAST;

-- To inspect the matches, run this in the same session:
-- SELECT * FROM comparisons WHERE next_rank IS NOT NULL ORDER BY edition, rank;
