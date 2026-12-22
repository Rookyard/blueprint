"""Turns a CSV of teas into src/data/teas.ts."""

import csv
import json
import sys
from pathlib import Path

HEADER = "import type { Tea } from './types';\n\n"


def read_rows(path):
    """Reads the spreadsheet, skipping rows without a name."""
    with open(path, newline="", encoding="utf-8") as file:
        return [row for row in csv.DictReader(file) if row.get("name")]


def slug(name):
    return name.strip().lower().replace(" ", "-")


def to_seconds(text):
    """Accepts "2:30" or "150"."""
    if ":" not in text:
        return int(text)
    minutes, seconds = text.split(":")
    return int(minutes) * 60 + int(seconds)


class TeaWriter:
    def __init__(self, target):
        self.target = Path(target)

    def line(self, row):
        tea = {
            "id": slug(row["name"]),
            "name": row["name"].strip(),
            "heat": int(row["heat"]),
            "steep": to_seconds(row["steep"]),
            "strength": row.get("strength") or "medium",
        }
        return f"  {json.dumps(tea, ensure_ascii=False)},"

    def write(self, rows):
        lines = [self.line(row) for row in rows]
        body = "export const teas: Tea[] = [\n" + "\n".join(lines) + "\n];\n"
        self.target.write_text(HEADER + body, encoding="utf-8")


def main(source, target="src/data/teas.ts"):
    rows = read_rows(source)
    TeaWriter(target).write(rows)
    print(f"Wrote {len(rows)} teas to {target}")


if __name__ == "__main__":
    main(*sys.argv[1:])
