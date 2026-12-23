#!/usr/bin/env python3
"""Run CircuitPython's own test files on the WASM build and on the unix port
(same source tree, same core) and report where their output differs.

    python3 sim_tests/compare_suite.py build-standard-sdk34/circuitpython.wasm \
        ../unix/build-standard/micropython ../../tests/basics ../../tests/float

The unix port is the reference: a test that differs points at the WASM
port (pause/resume, missing modules, heap size, ...), not at the core.
Run from ports/wasm.  Writes sim_tests/compare_suite_report.txt.
"""

import concurrent.futures
import os
import shutil
import subprocess
import sys

TIMEOUT = 90   # big-int tests are slow when two run at once on one CPU
STAGE = "_suite"   # tests are copied under ports/wasm so WASI can open them


def run(cmd, cwd):
    try:
        out = subprocess.run(cmd, cwd=cwd, capture_output=True, timeout=TIMEOUT).stdout
    except subprocess.TimeoutExpired:
        return "<timeout>"
    text = out.decode("utf-8", "replace").replace("\r", "")
    lines = [l for l in text.split("\n") if not l.startswith("[runner]")]
    return "\n".join(lines).strip().replace('"/' + STAGE + "/", '"' + STAGE + "/")


def main():
    wasm, unix, *dirs = sys.argv[1:]
    unix = os.path.abspath(unix)
    here = os.getcwd()
    if os.path.exists(STAGE):
        shutil.rmtree(STAGE)
    os.makedirs(STAGE)
    tests = []
    for d in dirs:
        for name in sorted(os.listdir(d)):
            if name.endswith(".py"):
                dest = os.path.join(STAGE, os.path.basename(d) + "__" + name)
                shutil.copy(os.path.join(d, name), dest)
                tests.append(dest)

    def one(path):
        got = run(["node", "sim_tests/run_py.mjs", wasm, path], here)
        ref = run([unix, path], here)
        return path, got, ref

    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        for path, got, ref in pool.map(one, tests):
            results.append((path, got == ref, got, ref))

    same = sum(1 for r in results if r[1])
    lines = [f"{same} of {len(results)} tests give the same output on WASM and unix", ""]
    for path, ok, got, ref in results:
        if not ok:
            g = got.splitlines()[-1] if got else "<no output>"
            r = ref.splitlines()[-1] if ref else "<no output>"
            lines.append(f"DIFF {os.path.basename(path)}\n    wasm: {g[:150]}\n    unix: {r[:150]}")
    report = "\n".join(lines)
    with open("sim_tests/compare_suite_report.txt", "w") as f:
        f.write(report + "\n")
    print(lines[0])
    shutil.rmtree(STAGE)


if __name__ == "__main__":
    main()
