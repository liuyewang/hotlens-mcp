"""Offline preflight for a trusted HotLens report ZIP and its sibling originals."""
import argparse
import csv
import hashlib
import io
from pathlib import Path
import re
import subprocess
from urllib.parse import urlsplit
from zipfile import ZipFile


def check_editorial(rows):
    # This format is for original reporting questions, not platform ranking exports.
    fields = {"page", "lead", "source", "source_url", "chinese_search", "check", "ask", "question", "limit"}
    for row in rows:
        if row.get("page") not in set("12345") or set(row) != fields or not all(v.strip() for v in row.values()):
            raise ValueError("Expected only the editorial worksheet fields")
        url = urlsplit(row["source_url"])
        if url.scheme != "https" or not url.hostname or url.username is not None:
            raise ValueError("Invalid source link")
    for page in "12345":
        items = [r for r in rows if r["page"] == page]
        questions = {r["question"].strip() for r in items}
        if len(questions) != 3 or len({r["lead"] for r in items}) != 1:
            raise ValueError("Expected one lead and three questions on page " + page)
        pairs = {(r["source_url"], r["question"].strip()) for r in items}
        if len(pairs) != len(items):
            raise ValueError("Duplicate source and question")


def check(path, editorial=False):
    with ZipFile(path) as archive:
        names = archive.namelist()
        pdf = next((n for n in names if re.fullmatch(r"HotLens-[A-Za-z0-9-]+\.pdf", n)), None)
        if not pdf or sorted(names) != sorted([pdf, "editor-sources.csv"]):
            raise ValueError("Expected the report PDF and editor-sources.csv only")
        for name in names:
            if archive.read(name) != (path.parent / name).read_bytes():
                raise ValueError("Stale or damaged attachment")
        info = subprocess.check_output(["pdfinfo", "-"], input=archive.read(pdf))
        if not re.search(rb"^Pages:\s+5\s*$", info, re.M):
            raise ValueError("Expected five PDF pages")
        data = archive.read("editor-sources.csv").decode("utf-8-sig")
        reader = csv.DictReader(io.StringIO(data))
        if not reader.fieldnames or len(set(reader.fieldnames)) != len(reader.fieldnames):
            raise ValueError("Missing or duplicate CSV header")
        rows = list(reader)
        if any(not isinstance(v, str) or v.lstrip().startswith(("=", "+", "-", "@"))
               for row in rows for v in row.values()):
            raise ValueError("Malformed or unsafe CSV cell")
        if editorial:
            check_editorial(rows)
        else:
            for page in "12345":
                if {r.get("type") for r in rows if r.get("page") == page} != {"ranking", "context"}:
                    raise ValueError("Missing ranking or context on page " + page)
        if any(r.get("page") not in set("12345") for r in rows):
            raise ValueError("Unexpected page reference")
    print(path.name, len(rows), "source rows", hashlib.sha256(path.read_bytes()).hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--editorial", action="store_true", help="Require the editorial worksheet without ranking columns")
    parser.add_argument("files", type=Path, nargs="+")
    args = parser.parse_args()
    for filename in args.files:
        check(filename, args.editorial)
