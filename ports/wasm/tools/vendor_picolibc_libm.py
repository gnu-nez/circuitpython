#!/usr/bin/env python3
# This file is part of the CircuitPython project: https://circuitpython.org
# SPDX-License-Identifier: MIT
"""Vendor picolibc 1.8.8's maths library into lib/picolibc-libm, for the MagTag.

The real MagTag's firmware links picolibc 1.8.8's maths: CircuitPython 11.0.1's ESP-IDF (adafruit/esp-idf cb733171, and
10.3.2's 2b900d12 before it) defaults to picolibc under gcc, and its toolchain (xtensa-esp-elf esp-15.2.0_20251204) packages picolibc 1.8.8,
built with no maths options, so its traditional (fdlibm-derived) float code.  The port compiles these sources as that
build does and links them as an archive, so the linker takes what the MagTag needs, as on the board.

What it copies, from the release archive (its SHA-256 checked):
  every source newlib/libm/math/meson.build and newlib/libm/common/meson.build list, but EXCLUDED's;
  the headers those sources include, as the compiler reports them (-M), from picolibc's own include tree;
  COPYING.picolibc and COPYING.NEWLIB; MANIFEST.txt (version, URL, hash, files, exclusions).

  tools/vendor_picolibc_libm.py [--archive picolibc-1.8.8.tar.gz] [--wasi-sdk DIR]     (from ports/wasm)
Without --archive it downloads the release from codeload.github.com.
"""
import argparse, hashlib, io, os, re, shutil, subprocess, sys, tarfile, tempfile, urllib.request

VERSION = '1.8.8'
URL = f'https://codeload.github.com/picolibc/picolibc/tar.gz/refs/tags/{VERSION}'
SHA256 = 'b7acd0094b3c2c265e0f41bfa9d29ab85a47e1a02d65cf4929b1886158e8c261'
EXCLUDED = {
    'newlib/libm/common/exp10l.c': 'long double: 64-bit on the Xtensa, 128-bit on WebAssembly; the MagTag uses none',
    'newlib/libm/common/math_denorml.c': 'long double, as exp10l.c',
    'newlib/libm/common/s_lrint.c': "includes stdio.h, from picolibc's separate stdio (tinystdio); lrint isn't used by the MagTag's build",
}
OUT = 'lib/picolibc-libm'
HERE = os.path.dirname(os.path.abspath(__file__))
PORT = os.path.dirname(HERE)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--archive')
    ap.add_argument('--wasi-sdk', default=os.environ.get('WASI_SDK', os.path.expanduser('~/.local/bin/wasi-sdk-34.0-x86_64-linux')))
    a = ap.parse_args()
    data = open(a.archive, 'rb').read() if a.archive else urllib.request.urlopen(URL, timeout=120).read()
    got = hashlib.sha256(data).hexdigest()
    if got != SHA256:
        sys.exit(f'picolibc {VERSION}: SHA-256 {got}, expected {SHA256}: not the release this port pins')
    with tempfile.TemporaryDirectory(prefix='picolibc-') as t:
        tarfile.open(fileobj=io.BytesIO(data)).extractall(t, filter='data')
        top = os.path.join(t, f'picolibc-{VERSION}')
        srcs = []
        for d in ('newlib/libm/math', 'newlib/libm/common'):
            listed = sorted(set(re.findall(r"'([a-z_0-9]+\.c)'", open(os.path.join(top, d, 'meson.build')).read())))
            srcs += [f'{d}/{f}' for f in listed if f'{d}/{f}' not in EXCLUDED]
        clang = os.path.join(a.wasi_sdk, 'bin', 'clang')
        res = subprocess.run([clang, '-print-resource-dir'], capture_output=True, text=True, check=True).stdout.strip()
        gen = os.path.join(PORT, 'port', 'picolibc')
        headers = set()   # (every file a source includes from picolibc's tree: headers, and .c files picolibc #includes)
        for s in srcs:
            r = subprocess.run([clang, '--target=wasm32-wasip1', '-nostdinc', '-isystem', os.path.join(res, 'include'), '-I', gen,
                                '-I', os.path.join(top, 'newlib/libc/include'), '-I', os.path.join(top, 'newlib/libm/common'),
                                '-D__FLOAT_WORD_ORDER__=__ORDER_LITTLE_ENDIAN__', '-M', os.path.join(top, s)], capture_output=True, text=True)
            if r.returncode:
                sys.exit(f'{s}: its headers not found:\n{r.stderr[:600]}')
            for h in r.stdout.replace('\\\n', ' ').split()[1:]:
                h = os.path.realpath(h)
                if h.startswith(os.path.realpath(top) + os.sep) and h != os.path.realpath(os.path.join(top, s)):   # (any file it includes: picolibc includes .c files too, log2.c)
                    headers.add(os.path.relpath(h, os.path.realpath(top)))
        out = os.path.join(PORT, OUT)
        shutil.rmtree(out, ignore_errors=True)
        files = sorted(srcs) + sorted(headers) + ['COPYING.picolibc', 'COPYING.NEWLIB']
        for f in files:
            os.makedirs(os.path.dirname(os.path.join(out, f)) or out, exist_ok=True)
            shutil.copy2(os.path.join(top, f), os.path.join(out, f))
        # The sources to compile, as picolibc's build compiles them: its meson.build lists, not every .c here (some are
        # only #included, the newer code among them, which compiled alone would define expf, cosf ... a second time).
        open(os.path.join(out, 'SOURCES.txt'), 'w').write(''.join(f + '\n' for f in sorted(srcs)))
        with open(os.path.join(out, 'MANIFEST.txt'), 'w') as m:
            m.write(f'picolibc {VERSION}, its maths library, vendored by tools/vendor_picolibc_libm.py (the MagTag\'s maths, as its real firmware links it).\n'
                    f'Source: {URL}\nSHA-256: {SHA256}\nUnchanged copies; the port\'s picolibc.h is its own (port/picolibc/picolibc.h).\n\n'
                    'Not copied (sources newlib/libm/{math,common}/meson.build list):\n')
            for k, v in EXCLUDED.items():
                m.write(f'  {k}: {v}\n')
            m.write(f'\n{len(srcs)} sources, {len(headers)} headers:\n')
            for f in files:
                m.write(f'  {f}\n')
        print(f'{OUT}: {len(srcs)} sources, {len(headers)} headers, 2 licence files; {len(EXCLUDED)} not copied (MANIFEST.txt)')


if __name__ == '__main__':
    main()
