"""Run with python3 -m unittest discover -s test -p test_check_report.py."""
from pathlib import Path
import runpy
import unittest


check_editorial = runpy.run_path(str(Path(__file__).resolve().parents[1] / "ops/check-report.py"))["check_editorial"]


class EditorialWorksheet(unittest.TestCase):
    def setUp(self):
        self.rows = [
            dict(page=page, lead="Lead " + page, source="Issuer", source_url="https://example.org/report",
                 chinese_search="车型", check="Match trim", ask="Dealer", question="Question " + i, limit="Presale")
            for page in "12345" for i in "123"
        ]

    def test_multiple_sources_for_one_question(self):
        check_editorial(self.rows + [dict(self.rows[0], source_url="https://example.org/update")])

    def test_rejects_unsafe_or_incomplete_sheet(self):
        for change in [dict(rank="1"), dict(original_title="Title"), dict(page="0"),
                       dict(source_url="http://example.org"), dict(ask=" "), dict(lead="Other"),
                       dict(question="Question 2")]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                check_editorial([dict(self.rows[0], **change)] + self.rows[1:])
        for rows in [self.rows[:-1], self.rows[3:], self.rows + self.rows[:1]]:
            with self.assertRaises(ValueError):
                check_editorial(rows)
