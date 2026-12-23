#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""The library installer's files: the Adafruit bundle's libraries as the page serves them.

Each top-level library of the bundle's lib/ (a module or a package) compiled to .mpy with CircuitPython's own mpy-cross
(what circup installs on a board: an .mpy imports in about 1.4 ms where the .py is compiled on import, 15-19 ms for
asyncio) into OUT/<library>/..., and OUT/index.json: the bundle's date, the mpy version, and per library its files
(paths under /lib on a board) and its requirements, as the bundle gives them (requirements/<library>/requirements.txt,
pip names, mapped to libraries through each requirements/<library>/pyproject.toml's project name; names that map to no
library in the bundle, Adafruit-Blinka and the other desktop-only ones, are left out, as circup leaves them).  Which
requirements a board already has built in is for the page to decide (each build's modules.json).

    python3 tools/make_library_index.py --bundle BUNDLE_DIR [--out libraries] [--mpy-cross PATH] [--only a,b]
      --only: these libraries and what they require (a test's few, in seconds; the whole bundle takes minutes)
      BUNDLE_DIR: the unzipped py bundle (its lib/ and requirements/), e.g. adafruit-circuitpython-bundle-py-20261106
"""
import argparse, json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOP = os.path.dirname(os.path.dirname(HERE))


def norm(pip_name):
    return re.sub(r'[-_.]+', '-', pip_name.strip().lower())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--bundle', required=True)
    ap.add_argument('--out', default=os.path.join(HERE, 'libraries'))
    ap.add_argument('--mpy-cross', default=os.path.join(TOP, 'mpy-cross/build/mpy-cross'))
    ap.add_argument('--only', help='these libraries (comma-separated) and what they require')
    a = ap.parse_args()
    lib, req = os.path.join(a.bundle, 'lib'), os.path.join(a.bundle, 'requirements')
    version = subprocess.run([a.mpy_cross, '--version'], capture_output=True, text=True).stdout.strip()
    m = re.search(r'mpy v([\d.]+)', version)
    names = sorted(n[:-3] if n.endswith('.py') else n for n in os.listdir(lib)
                   if (n.endswith('.py') or os.path.isdir(os.path.join(lib, n))) and not n.startswith(('.', '__')))
    pip_to_lib = {}
    for n in names:
        pp = os.path.join(req, n, 'pyproject.toml')
        if os.path.isfile(pp):
            mm = re.search(r'^name\s*=\s*"([^"]+)"', open(pp).read(), re.M)
            if mm:
                pip_to_lib[norm(mm.group(1))] = n
    def requirements_of(n):
        out = []
        rt = os.path.join(req, n, 'requirements.txt')
        if os.path.isfile(rt):
            for line in open(rt):
                line = line.split('#')[0].strip()
                if line:
                    dep = pip_to_lib.get(norm(re.split(r'[<>=!~;\[ ]', line, maxsplit=1)[0]))
                    if dep and dep != n and dep not in out:
                        out.append(dep)
        return out
    if a.only:
        want, todo = set(), [x.strip() for x in a.only.split(',') if x.strip()]
        while todo:
            n = todo.pop()
            if n in names and n not in want:
                want.add(n)
                todo += requirements_of(n)
        names = sorted(want)
    index = {'bundle': os.path.basename(os.path.normpath(a.bundle)), 'mpy': m.group(1) if m else '?', 'mpy_cross': version,
             'libraries': {}}
    failed = []
    for n in names:
        src = os.path.join(lib, n + '.py') if os.path.isfile(os.path.join(lib, n + '.py')) else os.path.join(lib, n)
        files = []
        sources = [src] if src.endswith('.py') else [os.path.join(r, f) for r, _, fs in os.walk(src) for f in sorted(fs)
                                                      if not r.endswith('__pycache__')]
        for f in sorted(sources):
            rel = os.path.relpath(f, lib)
            if f.endswith('.py'):
                out_rel = rel[:-3] + '.mpy'
                dest = os.path.join(a.out, out_rel)
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                r = subprocess.run([a.mpy_cross, '-o', dest, '-s', rel, f], capture_output=True, text=True)
                if r.returncode:
                    failed.append((rel, (r.stderr or r.stdout).strip()[:200]))
                    continue
            else:                                                      # data a package carries (fonts, images, ...)
                out_rel = rel
                dest = os.path.join(a.out, out_rel)
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                with open(f, 'rb') as fi, open(dest, 'wb') as fo:
                    fo.write(fi.read())
            files.append(out_rel.replace(os.sep, '/'))
        index['libraries'][n] = {'files': files, 'requires': requirements_of(n)}
    with open(os.path.join(a.out, 'index.json'), 'w') as f:
        json.dump(index, f, indent=1, sort_keys=True)
    size = sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(a.out) for f in fs)
    print(f"{len(index['libraries'])} libraries, {sum(len(v['files']) for v in index['libraries'].values())} files, "
          f"{size // 1024} KB in {a.out} (mpy v{index['mpy']}); {len(failed)} files failed to compile")
    for rel, err in failed[:10]:
        print(f'  failed: {rel}: {err}')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
