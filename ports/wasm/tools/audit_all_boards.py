#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""The MicroPython settings audit on every simulated board, against each real board's own configuration, aggregated.

tools/audit_mpconfig.py BOARD VARIANT FULL --real REAL PORT compares one board's settings with its real board's
(tools/real_mpconfig.py); this runs it for every board in tools/fidelity_gate.py's table (each real board's full-build
setting from its port's make files, as the gate does) and gathers the results: which settings differ on every board,
which on some (and on which, with what values: simulator/real), and how that matches the gate's accepted settings
(sim_tests/fidelity/accepted.txt): a difference with no acceptance, an acceptance with no difference left.  What a
change to the port's configuration does across the boards, in one run (it found the ROM level: 87 settings differing
somewhere where the gate's older audit saw 21).

    python3 tools/audit_all_boards.py [--out DIR] [--boards a,b,...]       (from ports/wasm; the boards built)
"""
import argparse, collections, os, re, subprocess, sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOP = os.path.dirname(os.path.dirname(HERE))


def boards_table():
    src = open(os.path.join(HERE, 'tools/fidelity_gate.py')).read()
    return [(m.group(1), m.group(3), m.group(4), m.group(5)) for m in re.finditer(
        r"'([a-z0-9_.]+)': \('(build-[^']+)', '([a-z]+)', '([a-z0-9_.]+)', '([a-z-]+)'\)", src)]


def real_full_build(real, port):
    with open('/tmp/audit_all_print.mk', 'w') as f:
        f.write('print-full:\n\t@echo "FULL=$(CIRCUITPY_FULL_BUILD)"\n')
    out = subprocess.run(['make', '-f', 'Makefile', '-f', '/tmp/audit_all_print.mk', f'BOARD={real}', 'print-full'],
                         cwd=os.path.join(TOP, 'ports', port), capture_output=True, text=True).stdout
    m = re.search(r'^FULL=(\d)', out, re.M)
    return m.group(1) if m else '1'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', help='keep each board\'s audit output here (BOARD.txt)')
    ap.add_argument('--boards', help='only these boards (comma-separated)')
    a = ap.parse_args()
    table = boards_table()
    if a.boards:
        want = set(a.boards.split(','))
        table = [t for t in table if t[0] in want]
    if a.out:
        os.makedirs(a.out, exist_ok=True)
    rows = collections.defaultdict(dict)
    for board, variant, real, port in table:
        r = subprocess.run([sys.executable, os.path.join(HERE, 'tools/audit_mpconfig.py'), board, variant,
                            real_full_build(real, port), '--real', real, port], cwd=HERE, capture_output=True, text=True)
        text = r.stdout + r.stderr
        if a.out:
            open(os.path.join(a.out, board + '.txt'), 'w').write(text)
        n = 0
        for m in re.finditer(r'^\s+(MICROPY_[A-Z0-9_]+)\s+port\s+(\S+)\s+circuitpython\s+(\S+)', text, re.M):
            rows[m.group(1)][board] = (m.group(2), m.group(3))
            n += 1
        print(f'{board}: {n} differences', file=sys.stderr)
    boards = [t[0] for t in table]
    everywhere = sorted(n for n, d in rows.items() if len(d) == len(boards))
    some = sorted(n for n, d in rows.items() if len(d) < len(boards))
    print(f'{len(rows)} settings differ on some board; {len(everywhere)} on all {len(boards)}; {len(some)} on some')
    for title, names in (('on every board', everywhere), ('on some boards', some)):
        print(f'-- {title}:')
        for n in names:
            d = rows[n]
            vals = ' '.join(sorted({f'{p}/{r}' for p, r in d.values()}))
            where = '' if len(d) == len(boards) else '  [' + ','.join(sorted(d)) + ']'
            print(f'  {n[8:]:40s} {vals}{where}')
    acc = os.path.join(HERE, 'sim_tests/fidelity/accepted.txt')
    accepted = {l.split('|')[2] for l in open(acc).read().splitlines() if l.count('|') >= 3 and l.split('|')[1] == 'setting'}
    missing = sorted(set(rows) - accepted)
    stale = sorted(accepted - set(rows))
    print(f'-- against the gate\'s accepted settings ({len(accepted)}): {len(missing)} differing without one, '
          f'{len(stale)} accepted no longer differing')
    for n in missing:
        print(f'  not accepted: {n}')
    for n in stale:
        print(f'  stale: {n}')
    return 1 if missing else 0


if __name__ == '__main__':
    sys.exit(main())
