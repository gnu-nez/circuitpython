#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Do the tests that take libraries from the bundle copy everything those libraries need?  (D35: a board freezes only
what its real firmware does, so a test's /lib must hold, as a user's would, each library's requirements too:
adafruit_circuitplayground needs neopixel on the Bluefruit, which freezes none.)

For each sim_tests test using CPWASM_BUNDLE_LIB: the boards it names (those built), the bundle libraries it copies (names
in cp(path.join(X, 'name')) calls, *LIBS* arrays, or lists a loop copies; with or without .py), their requirements resolved with the index (tools/make_library_index.py
--out INDEX_DIR), and any requirement neither named nor built into the board (its build's modules.json).  Per file, not
per section: a gap inside one part of a test can hide behind another part's copy (the test itself still finds it).

    python3 tools/check_test_libraries.py INDEX_DIR        (from ports/wasm, the boards built)
"""
import glob, json, os, re, sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
index = json.load(open(os.path.join(sys.argv[1], 'index.json')))['libraries']
src = open(os.path.join(HERE, 'tools/fidelity_gate.py')).read()
builds = {m.group(1): m.group(2) for m in re.finditer(r"'([a-z0-9_.]+)': \('(build-[^']+)'", src)}


def closure(names):
    out, todo = set(), list(names)
    while todo:
        n = todo.pop()
        if n in index and n not in out:
            out.add(n)
            todo += index[n]['requires']
    return out


gaps = 0
for f in sorted(glob.glob(os.path.join(HERE, 'sim_tests/**/*.mjs'), recursive=True)):
    text = open(f).read()
    if 'CPWASM_BUNDLE_LIB' not in text:
        continue
    # the libraries it copies: names in cp(path.join(X, 'name')) calls, in a *LIBS* array, or in a list a loop copies
    spans = re.findall(r"cp\(path\.join\(\w+,\s*['\"]([\w.]+)['\"]", text)
    for arr in re.findall(r"(?:const|let)\s+\w*LIBS?\w*\s*=\s*\[([^\]]*)\]", text) + re.findall(r"for \(const \w+ of \[([^\]]*)\]\)\s*await cp", text):
        spans += re.findall(r"['\"]([\w.]+)['\"]", arr)
    libs = {n[:-3] if n.endswith('.py') else n for n in spans} & set(index)
    named = set(re.findall(r"""['"]([A-Za-z_][\w.]*)['"]""", text))
    boards = sorted(n for n in named if n in builds)
    if not libs or not boards:
        continue
    for b in boards:
        mj = os.path.join(HERE, builds[b], 'modules.json')
        if not os.path.isfile(mj):
            print(f'?    {os.path.relpath(f, HERE)} on {b}: no modules.json (build it)')
            continue
        m = json.load(open(mj))
        has = set(m['builtin']) | set(m['frozen'])
        missing = sorted(closure(libs) - libs - has)
        if missing:
            gaps += 1
            print(f'GAP  {os.path.relpath(f, HERE)} on {b}: copies {sorted(libs)}; needs too: {missing}')
print(f'== {gaps} gap(s)')
sys.exit(1 if gaps else 0)
