#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""The licence notices that go with the simulator's built files (the website, tools/make_site.sh).

Each board's firmware (circuitpython.wasm) has code from other projects compiled in; their licences ask for their
notices to go with binary copies.  This finds what each build compiled from its dependency files (the .P and .d
files the build leaves: every source and header it read), the Python libraries frozen into it (its manifest, read
with MicroPython's own tools/manifestfile.py), and the library installer's libraries (libraries/index.json, from the
Adafruit bundle), and writes:

    OUT/NOTICES.txt    for each component: its licence, the builds it's in, where its source is, and the copyright
                       and licence notices from the headers of the files actually used
    OUT/texts/         the full licence texts the notices name

    python3 tools/make_notices.py OUT [--libraries SITE/libraries/index.json --bundle BUNDLE_DIR]
                                                        (from ports/wasm; every target built, submodules fetched)
"""
import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile

PORT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOP = os.path.dirname(os.path.dirname(PORT))
LIC = 'ports/wasm/LICENSES/'

# The components from other projects, by where their files are (repository-relative), longest prefix first: name,
# licence, the licence files to include, and the project's home (a submodule's source at its commit is added).
COMPONENTS = [
    ('lib/mbedtls/', 'Mbed TLS (TF-PSA-Crypto)', 'Apache-2.0 OR GPL-2.0-or-later (used under Apache-2.0)',
     ['lib/mbedtls/LICENSE', 'lib/mbedtls/tf-psa-crypto/LICENSE', LIC + 'Apache-2.0.txt'], 'https://github.com/Mbed-TLS/mbedtls'),
    ('lib/tinyusb/', 'TinyUSB', 'MIT', ['lib/tinyusb/LICENSE'], 'https://github.com/hathach/tinyusb'),
    ('lib/mp3/', 'Helix MP3 decoder (Adafruit_MP3)', 'RPSL-1.0 / RCSL-1.0 (its notice below; its source at the address given)',
     [], 'https://github.com/adafruit/Adafruit_MP3'),
    ('lib/oofatfs/', 'FatFs (ChaN), as MicroPython\'s oofatfs', 'BSD-1-Clause (its notice below)', [], 'http://elm-chan.org/fsw/ff/'),
    ('lib/tlsf/', 'TLSF (Matthew Conte)', 'BSD-3-Clause', ['LICENSES/BSD-3-Clause.txt'], 'https://github.com/espressif/tlsf'),
    ('lib/uzlib/', 'uzlib', 'Zlib (its notices below)', [], 'https://github.com/pfalcon/uzlib'),
    ('lib/quirc/', 'quirc', 'ISC', ['lib/quirc/LICENSE'], 'https://github.com/adafruit/quirc'),
    ('lib/tjpgd/', 'TJpgDec (ChaN)', 'its own permissive licence (its notice below)', [], 'http://elm-chan.org/fsw/tjpgd/'),
    ('lib/AnimatedGIF/', 'AnimatedGIF (BitBank Software)', 'Apache-2.0', [LIC + 'Apache-2.0.txt'], 'https://github.com/bitbank2/AnimatedGIF'),
    ('lib/protomatter/', 'Adafruit Protomatter', 'BSD (its notice below: all its text with any redistribution)', [],
     'https://github.com/adafruit/Adafruit_Protomatter'),
    ('lib/libm/', 'MicroPython\'s libm (from musl and FreeBSD/Sun fdlibm)', 'MIT, and Sun\'s fdlibm notice (below)',
     [LIC + 'wasi-libc/musl-COPYRIGHT'], 'musl and FreeBSD, by MicroPython'),
    ('lib/re1.5/', 're1.5 (Russ Cox, Paul Sokolovsky)', 'BSD-3-Clause', [LIC + 're1.5-LICENSE'], 'https://github.com/pfalcon/re1.5'),
    ('lib/adafruit_floppy/', 'Adafruit Floppy', 'MIT', ['lib/adafruit_floppy/license.txt'], 'https://github.com/adafruit/Adafruit_Floppy'),
    ('ports/wasm/lib/picolibc-libm/', 'picolibc 1.8.8\'s libm', 'BSD-3-Clause and others (its notices below)',
     ['ports/wasm/lib/picolibc-libm/COPYING.picolibc', 'ports/wasm/lib/picolibc-libm/COPYING.NEWLIB'], 'https://github.com/picolibc/picolibc'),
    ('extmod/ulab/', 'ulab (Zoltán Vörös)', 'MIT', ['extmod/ulab/LICENSE'], 'https://github.com/v923z/micropython-ulab'),
    ('ports/espressif/esp-camera/', 'esp32-camera (Espressif)', 'Apache-2.0', ['ports/espressif/esp-camera/LICENSE'],
     'https://github.com/adafruit/esp32-camera'),
]
ESPIDF = ('Espressif ESP-IDF headers (in ports/wasm/shims)', 'Apache-2.0', [LIC + 'Apache-2.0.txt'], 'https://github.com/espressif/esp-idf')
WASILIBC = ('wasi-libc (the C library wasi-sdk 34 links in: musl, cloudlibc, dlmalloc)',
            'Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT; musl MIT; cloudlibc BSD-2-Clause; dlmalloc CC0',
            [LIC + 'wasi-libc/LICENSE', LIC + 'wasi-libc/LICENSE-MIT', LIC + 'wasi-libc/musl-COPYRIGHT', LIC + 'wasi-libc/cloudlibc-LICENSE'],
            'https://github.com/WebAssembly/wasi-libc/tree/2e6fb9d8ee0cdf9e431fbcabe8af3115de000a13')
OWN = ('CircuitPython, MicroPython and this port', 'MIT', ['LICENSE', 'LICENSE_MicroPython'], None)

LICENCE_WORDS = re.compile(r'(?i)copyright|licen[sc]e[ds]? |licen[sc]ed|redistribut|all rights? reserved|freely granted|permission (is hereby )?(granted|to use)|SPDX-')


def run(*a, **k):
    return subprocess.run(list(a), capture_output=True, text=True, **k)


def targets():
    names = run('sh', os.path.join(PORT, 'tools/targets.sh')).stdout.split()
    return [(t, run('sh', os.path.join(PORT, 'tools/targets.sh'), 'dir', t).stdout.strip(),
             run('sh', os.path.join(PORT, 'tools/targets.sh'), 'args', t).stdout.split()) for t in names]


def repo_path(p, build):
    """A dependency file's path, repository-relative (None for one outside the repository: the SDK's)."""
    if p.startswith('/'):
        ap = os.path.normpath(p)
    else:
        ap = os.path.normpath(os.path.join(PORT, p))       # (make runs in ports/wasm)
    if ap.startswith(TOP + os.sep):
        return os.path.relpath(ap, TOP)
    m = re.search(r'/(?:lib|extmod|ports|py|shared|shared-bindings|shared-module|supervisor|frozen)/', ap)
    if m and os.path.exists(os.path.join(TOP, ap[m.start() + 1:])):
        return ap[m.start() + 1:]                          # (built at another path: CI's build job)
    return None


def dependencies(build):
    files = set()
    for root, _, names in os.walk(os.path.join(PORT, build)):
        for n in names:
            if n.endswith(('.P', '.d')):
                text = open(os.path.join(root, n), errors='replace').read()
                for tok in re.split(r'[\s\\]+', text):
                    if tok and not tok.endswith(':'):
                        rp = repo_path(tok, build)
                        if rp and os.path.isfile(os.path.join(TOP, rp)):
                            files.add(rp)
    return files


def notices(path):
    """The comment blocks near a file's top that carry a copyright or licence notice, as text."""
    try:
        lines = open(os.path.join(TOP, path), errors='replace').read().split('\n')[:160]
    except OSError:
        return []
    blocks, cur, in_block = [], [], False
    py = path.endswith('.py')
    for line in lines:
        s = line.strip()
        # (a comment: inside /* */, or a line starting //, *, # in Python, or FatFs's and TJpgDec's "/ " and "/-")
        is_comment = in_block or s.startswith(('/*', '//', '*', '/ ', '/-')) or s == '/' or (py and s.startswith('#'))
        if not py and s.startswith('/*'):
            in_block = '*/' not in s[2:]
        elif in_block and '*/' in s:
            in_block = False
            is_comment = True
        if is_comment and s:
            cur.append(re.sub(r'^\s*(/\*+!?|\*+/|\*|//+|#+|/)\s?', '', line).rstrip().rstrip('*/').rstrip())
        else:
            if cur:
                blocks.append(cur)
            cur = []
    if cur:
        blocks.append(cur)
    out = []
    for b in blocks:
        first = next((i for i, l in enumerate(b) if LICENCE_WORDS.search(l)), None)
        if first is None:
            continue
        b = b[first:]                                      # (from the notice on: not the file's description)
        if any('SPDX-License-Identifier' in l for l in b):
            # A file under a named licence (its text in texts/): its copyright and licence lines are its notice.
            b = [l for l in b if re.search(r'(?i)SPDX-|copyright|\(c\)|\u00a9', l)]
        text = '\n'.join(b).strip()
        if text:
            out.append(text)
    return out


def classify(path):
    for prefix, *info in COMPONENTS:
        if path.startswith(prefix):
            return prefix
    if path.startswith('ports/wasm/shims/') and any('Apache' in n for n in notices(path)):
        return 'espidf'
    return None


def submodule_source(prefix):
    """A submodule's address at the commit this tree uses."""
    path = prefix.rstrip('/')
    url = run('git', 'config', '-f', '.gitmodules', '--get', f'submodule.{path}.url', cwd=TOP).stdout.strip()
    sha = run('git', 'ls-tree', 'HEAD', path, cwd=TOP).stdout.split()
    if url and len(sha) >= 3 and sha[1] == 'commit':
        return f'{url.removesuffix(".git")}/tree/{sha[2]}'
    return None


def frozen_sources(build, args):
    """The source files frozen into a build: its manifest, as tools/makemanifest.py reads it."""
    probe = 'print-frozen:\n\t@echo "$(FROZEN_MANIFEST)|$(abspath $(BOARD_DIR))"\n'
    with tempfile.NamedTemporaryFile('w', suffix='.mk', delete=False) as f:
        f.write(probe)
    try:
        r = run('make', '-s', '-f', 'Makefile', '-f', f.name, *args, 'print-frozen', cwd=PORT)
    finally:
        os.remove(f.name)
    line = (r.stdout.strip().split('\n') or [''])[-1]
    if '|' not in line or not line.split('|')[0]:
        return []
    manifest, board_dir = line.split('|')
    sys.path.insert(0, os.path.join(TOP, 'tools'))
    import manifestfile
    m = manifestfile.ManifestFile(manifestfile.MODE_FREEZE, {'MPY_DIR': TOP, 'MPY_LIB_DIR': os.path.join(TOP, 'lib/micropython-lib'),
                                                              'PORT_DIR': PORT, 'BOARD_DIR': board_dir})
    m.execute(os.path.join(PORT, manifest))
    return sorted({os.path.relpath(r.full_path, TOP) for r in m.files()})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--libraries', help="the library installer's index.json")
    ap.add_argument('--bundle', help='the Adafruit bundle the installer was made from')
    a = ap.parse_args()
    out = os.path.abspath(a.out)
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(os.path.join(out, 'texts'))

    used = {}                                             # component key -> {"builds": set, "files": set}
    frozen = {}                                           # frozen library -> {"builds": set, "files": set}
    for name, build, args in targets():
        for p in dependencies(build):
            key = classify(p)
            if key:
                c = used.setdefault(key, {'builds': set(), 'files': set()})
                c['builds'].add(name); c['files'].add(p)
        for p in frozen_sources(build, args):
            m = re.match(r'frozen/([^/]+)/', p)
            lib = m.group(1) if m else 'this port\'s own modules (ports/wasm/modules)'
            f = frozen.setdefault(lib, {'builds': set(), 'files': set()})
            f['builds'].add(name); f['files'].add(p)

    texts = {}
    def text(path):
        """A licence file, copied into texts/; its name there."""
        if path not in texts:
            src = os.path.join(TOP, path)
            if not os.path.isfile(src):
                raise SystemExit(f'missing licence file: {path} (fetch the submodules: tools/fetch_submodules.sh)')
            name = path.replace('ports/wasm/', '').replace('/', '_')
            shutil.copyfile(src, os.path.join(out, 'texts', name + ('' if name.endswith('.txt') else '.txt')))
            texts[path] = 'texts/' + name + ('' if name.endswith('.txt') else '.txt')
        return texts[path]

    commit = run('git', 'rev-parse', '--short', 'HEAD', cwd=TOP).stdout.strip() or 'unknown'
    W = []
    W += ['Licences and notices: the CircuitPython WASM simulator, built from commit ' + commit,
          '(made by ports/wasm/tools/make_notices.py from the files each build compiled)', '',
          "Each board's firmware (build-*/circuitpython.wasm) is CircuitPython 10.3.2 and this WebAssembly port, with code",
          "from the projects below compiled in.  Each component's licence, the builds it is in, its source, and the",
          'copyright and licence notices from the files the builds used follow; the full licence texts are in texts/.', '']

    def section(title, licence, files, home, builds, notes):
        W.append('=' * 100)
        W.append(title)
        W.append(f'  Licence: {licence}')
        if files:
            W.append('  Licence texts: ' + ', '.join(text(f) for f in files))
        if home:
            W.append(f'  Source: {home}')
        if builds:
            W.append('  In: ' + ', '.join(sorted(builds)))
        # (The same notice in several files, once: compared without rule lines and runs of spaces.)
        seen, keys = [], set()
        for n in notes:
            n = '\n'.join(l for l in n.split('\n') if not re.fullmatch(r'[\s\-=*/#_.]{3,}', l)).strip()
            k = re.sub(r'\s+', ' ', n)
            if n and k not in keys:
                keys.add(k)
                seen.append(n)
        for n in seen:
            W.append('')
            W.extend('    ' + l if l else '' for l in n.split('\n'))
        W.append('')

    section('1. ' + OWN[0], OWN[1], OWN[2], 'this repository (ports/wasm, and CircuitPython itself)', None,
            ['Individual files name their own copyright holders (their SPDX-FileCopyrightText lines).'])
    section('2. ' + WASILIBC[0], WASILIBC[1], WASILIBC[2], WASILIBC[3], [t for t, *_ in targets()], [])
    n = 3
    for prefix, name, licence, files, home in COMPONENTS:
        if prefix not in used:
            continue
        c = used[prefix]
        notes = [x for p in sorted(c['files']) for x in notices(p)]
        src = submodule_source(prefix) or f'this repository, {prefix.rstrip("/")} (from {home})'
        section(f'{n}. {name}', licence, files, src, c['builds'], notes); n += 1
    if 'espidf' in used:
        c = used['espidf']
        section(f'{n}. {ESPIDF[0]}', ESPIDF[1], ESPIDF[2], ESPIDF[3], c['builds'],
                [x for p in sorted(c['files']) for x in notices(p)]); n += 1

    W += ['=' * 100, f'{n}. Python libraries frozen into a board\'s firmware', '']
    for lib in sorted(frozen):
        f = frozen[lib]
        lic = next((os.path.join('frozen', lib, x) for x in ('LICENSE', 'LICENSE.txt', 'license.txt')
                    if os.path.isfile(os.path.join(TOP, 'frozen', lib, x))), None)
        sp = sorted({m for p in f['files'] for x in notices(p) for m in re.findall(r'SPDX-License-Identifier:\s*(\S+)', x)})
        licence = ', '.join(sp) if sp else ('see its licence file' if lic else 'MIT (this port)')
        section(f'{lib}', licence, [lic] if lic else [], submodule_source(f'frozen/{lib}/') if lib.startswith(('Adafruit', 'CircuitPython')) else None,
                f['builds'], sorted({l for p in f['files'] for x in notices(p) for l in x.split('\n') if 'SPDX-FileCopyrightText' in l or re.match(r'(?i)copyright', l)}))
    n += 1

    if a.libraries and a.bundle:
        import json
        idx = json.load(open(a.libraries))
        W += ['=' * 100, f'{n}. The library installer\'s libraries (libraries/: the Adafruit CircuitPython Bundle '
              f'{idx.get("bundle", "")}, compiled with mpy-cross)', '',
              'Each library, its licence and its copyright lines, from its source files\' SPDX lines.  The licence texts:',
              '  MIT: ' + text('LICENSES/MIT.txt') + '; others as named, in texts/ where this repository has them.', '']
        for name in sorted(idx['libraries']):
            srcs = [os.path.join(a.bundle, 'lib', re.sub(r'\.mpy$', '.py', f)) for f in idx['libraries'][name].get('files', [])]
            ids, holders = set(), []
            for s in srcs:
                if s.endswith('.py') and os.path.isfile(s):
                    t = open(s, errors='replace').read(6000)
                    ids.update(re.findall(r'SPDX-License-Identifier:\s*([^\s*]+)', t))
                    for h in re.findall(r'SPDX-FileCopyrightText:\s*(.+)', t):
                        h = h.strip()
                        if h not in holders:
                            holders.append(h)
            for i in ids:
                p = f'LICENSES/{i}.txt'
                if os.path.isfile(os.path.join(TOP, p)):
                    text(p)
            W.append(f'  {name}: {", ".join(sorted(ids)) or "licence not stated in its files"}')
            W.extend(f'      {h}' for h in holders)
        W.append('')
        n += 1

    W += ['=' * 100, f'{n}. The page\'s own files', '',
          '  The page (board.html, magtag.html, js/): this port\'s code, MIT (section 1).',
          "  Board artwork: Adafruit's Fritzing library, CC BY-SA 3.0, each credited in its board's art/README.md.",
          '  Libraries and Learning System examples in boards/*/demos: MIT, each file with its own header.',
          '  The firmware for each board is built from this repository; its source is the commit named at the top.', '']
    open(os.path.join(out, 'NOTICES.txt'), 'w').write('\n'.join(W) + '\n')
    print(f'{os.path.relpath(out)}: NOTICES.txt ({len(W)} lines), {len(texts)} licence texts; '
          f'{len(used)} components compiled in, {len(frozen)} frozen libraries')


if __name__ == '__main__':
    main()
