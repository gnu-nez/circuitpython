#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""The firmware's inputs: every file of a commit except those tools/not_firmware.txt lists, and their fingerprint.

CI keys build reuse to the fingerprint (.github/workflows/wasm-port.yml, the "prior" job): two commits with the same
fingerprint build the same firmware, except its version string, which names the commit.  From ports/wasm:

  python3 tools/firmware_inputs.py [COMMIT]              the fingerprint (default HEAD)
  python3 tools/firmware_inputs.py --changed A [B]       the firmware inputs that differ between two commits (B
                                                         default HEAD): none means no rebuild
  python3 tools/firmware_inputs.py --not-inputs [COMMIT] the files the list leaves out

The list is read from the commit itself, so a fingerprint doesn't depend on what's checked out (--patterns FILE: a
list of your own).  Only git's trees are read, not files' contents: a clone without them (--filter=blob:none) will do.
Submodules count by the commit each points at.
"""
import argparse
import hashlib
import os
import re
import subprocess
import sys

LIST = "ports/wasm/tools/not_firmware.txt"
# The files that decide what is built, or how: never left out, whatever the list says (a list that left out one of them
# could hide a change to itself, or to the build, from the fingerprint).
NEVER = [LIST, "ports/wasm/tools/firmware_inputs.py", ".github/workflows/wasm-port.yml", "ports/wasm/tools/targets.sh",
         "ports/wasm/tools/fetch_submodules.sh", "ports/wasm/tools/requirements-build.txt",
         "ports/wasm/tools/board_modules.py", "ports/wasm/Makefile"]
SCHEME = b"firmware-inputs 1\n"     # (changes if the way the fingerprint is made changes)


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True).stdout


def patterns(commit, path=None):
    if path:
        text = open(path, encoding="utf-8").read()
    else:
        try:
            text = git("show", f"{commit}:{LIST}").decode()
        except subprocess.CalledProcessError:
            sys.exit(f"{commit} has no {LIST} (it came with 499): give a list with --patterns FILE")
    out = []
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        rx = ""
        i = 0
        while i < len(line):
            if line.startswith("**", i):
                rx += ".*"
                i += 2
            elif line[i] == "*":
                rx += "[^/]*"
                i += 1
            elif line[i] == "?":
                rx += "[^/]"
                i += 1
            else:
                rx += re.escape(line[i])
                i += 1
        out.append(re.compile(rx + r"\Z"))
    for path in NEVER:
        if leaves_out(path, out):
            sys.exit(f"{LIST} leaves out {path}, which decides what is built: take that pattern out")
    return out


def leaves_out(path, pats):
    return any(p.match(path) for p in pats)


def entries(commit):
    """(mode type id, path) for every file and submodule of the commit, in git's order."""
    for rec in git("ls-tree", "-r", "--full-tree", "-z", commit).split(b"\0"):
        if rec:
            meta, path = rec.split(b"\t", 1)
            yield meta.decode(), path.decode("utf-8", "surrogateescape")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("commit", nargs="?", default="HEAD")
    ap.add_argument("--changed", nargs="+", metavar="COMMIT")
    ap.add_argument("--not-inputs", action="store_true")
    ap.add_argument("--patterns", metavar="FILE")
    a = ap.parse_args()
    # Always the repository's root: paths in the list are from there.
    if a.patterns:
        a.patterns = os.path.abspath(a.patterns)
    os.chdir(git("rev-parse", "--show-toplevel").decode().strip())
    if a.changed:
        base, tip = a.changed[0], (a.changed[1] if len(a.changed) > 1 else "HEAD")
        pats = patterns(tip, a.patterns)
        names = git("diff", "--name-only", "-z", "--no-renames", base, tip).split(b"\0")
        changed = [n.decode("utf-8", "surrogateescape") for n in names if n]
        inputs = [n for n in changed if not leaves_out(n, pats)]
        # (The list itself is read from the tip: a change to it is a firmware input, as it is never on itself.)
        print("\n".join(inputs) if inputs else f"none of the {len(changed)} changed files is a firmware input")
        return 1 if inputs else 0
    pats = patterns(a.commit, a.patterns)
    h = hashlib.sha256(SCHEME)
    left = []
    for meta, path in entries(a.commit):
        if leaves_out(path, pats):
            left.append(path)
        else:
            h.update(f"{meta}\t{path}\n".encode("utf-8", "surrogateescape"))
    if a.not_inputs:
        print("\n".join(left))
    else:
        print(h.hexdigest())
    return 0


if __name__ == "__main__":
    sys.exit(main())
