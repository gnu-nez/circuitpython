#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Each test's time, for tools/run_tests.sh's shares of the list (SHARD=i/n): tools/test_times.txt.

  python3 tools/test_times.py RESULT... > tools/test_times.txt      (from ports/wasm)

RESULT: a test job's journal (test-results/*.tsv, its fourth column a test's seconds) or a test job's log as GitHub
keeps it (a run's log archive: every line timestamped, and a test's result line printed as the test ends, so its time
is the gap from the line before).  A test's time is its longest in any of them, rounded up, a second at least.  The
labels are the list's own (tools/run_tests.sh); a line no label begins isn't a test's.
"""
import datetime as dt
import math
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCRIPT = (HERE / 'run_tests.sh').read_text()


def labels():
    found = set(re.findall(r'(?:node_test|suite|cmd_test|page_test|mine) "([^"$]+)"', SCRIPT))
    pages = re.search(r'^PAGES="([^"]*)"', SCRIPT, re.M).group(1).split()
    found |= {f'page: {p}' for p in pages if p != 'magtag_page'}
    return sorted(found, key=len, reverse=True)          # (the longest first: a label can begin another)


def from_journal(path, times):
    for line in Path(path).read_text().splitlines():
        cols = line.split('\t')
        if len(cols) >= 4 and cols[3].isdigit():
            times[cols[0]] = max(times.get(cols[0], 0), int(cols[3]))


def from_log(path, times, known):
    prev = None
    for line in Path(path).read_text(encoding='utf-8-sig', errors='replace').splitlines():
        m = re.match(r'(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+)Z (.*)', line)
        if not m:
            continue
        t = dt.datetime.fromisoformat(m.group(1)[:26])
        text = m.group(2)
        if text.startswith('== tests:'):
            prev = t
            continue
        if prev is None or not re.match(r' {3}\S', text):
            continue
        rest = text[3:]
        label = next((k for k in known if rest.startswith(k) and (len(rest) == len(k) or rest[len(k)] == ' ')), None)
        if label:
            s = (t - prev).total_seconds()
            times[label] = max(times.get(label, 0), s)
        prev = t


def main(paths):
    if not paths:
        sys.exit(__doc__)
    known, times = labels(), {}
    for p in paths:
        (from_journal if p.endswith('.tsv') else from_log)(p, times, *([] if p.endswith('.tsv') else [known]))
    for label in sorted(times):
        print(f'{label}\t{max(1, math.ceil(times[label]))}')


if __name__ == '__main__':
    main(sys.argv[1:])
