"""Offline preflight for a trusted HotLens report ZIP and its sibling originals."""
import csv
import hashlib
import io
from pathlib import Path
import re
import subprocess
import sys
from zipfile import ZipFile


def check(path):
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
        rows = list(csv.DictReader(io.StringIO(data)))
        if any(not isinstance(v, str) or v.lstrip().startswith(("=", "+", "-", "@"))
               for row in rows for v in row.values()):
            raise ValueError("Malformed or unsafe CSV cell")
        for page in "12345":
            if {r["type"] for r in rows if r["page"] == page} != {"ranking", "context"}:
                raise ValueError("Missing ranking or context on page " + page)
        if any(r["page"] not in set("12345") for r in rows):
            raise ValueError("Unexpected page reference")
    print(path.name, len(rows), "source rows", hashlib.sha256(path.read_bytes()).hexdigest())


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("Usage: python3 ops/check-report.py REPORT.zip [...]")
    for filename in sys.argv[1:]:
        check(Path(filename))
