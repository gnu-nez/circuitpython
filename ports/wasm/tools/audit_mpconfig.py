#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Compare this port's MicroPython core settings with CircuitPython's.

This port began as MicroPython's Unix port and doesn't include
py/circuitpy_mpconfig.h, so its MICROPY_* settings can differ from a real
CircuitPython board's.  For every MICROPY_* setting circuitpy_mpconfig.h
defines, this compiles a small probe twice and prints the values side by side:
  port:   the board's real compiler flags (taken from `make -n`)
  ref:    py/circuitpy_mpconfig.h itself, with the same CIRCUITPY_* module
          flags, and CIRCUITPY_FULL_BUILD as the real board has it
Both probes are built with wasi-sdk and run with Node's WASI.

  tools/audit_mpconfig.py BOARD VARIANT FULL_BUILD(0|1) [--all]

Prints the settings that differ (or all with --all).
"""

import os, re, shlex, subprocess, sys, tempfile

PORT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOP = os.path.dirname(os.path.dirname(PORT))
WASI = os.environ.get("WASI_SDK", "/home/claude/tools/wasi-sdk-34.0-x86_64-linux")
board, variant, full = sys.argv[1], sys.argv[2], sys.argv[3]
show_all = "--all" in sys.argv

# The board's compiler flags, from the qstr preprocessing command make would run.
build = f"build-{board}-{variant}" if board != "wasm_browser" else f"build-{variant}"
cmd = subprocess.run(["make", "-B", "-n", f"VARIANT={variant}", f"BOARD={board}", f"WASI_SDK={WASI}",
                      f"{build}/py/obj.o"], cwd=PORT, capture_output=True, text=True).stdout
line = next(l for l in cmd.splitlines() if "makeqstrdefs.py pp" in l and " cflags " in l)
cflags = shlex.split(line.split(" cflags ", 1)[1].split(" cxxflags ")[0].split(" sources ")[0])
cflags = [f for f in cflags if not f.startswith("-M")]

names = sorted(set(re.findall(r"#define (MICROPY_[A-Z0-9_]+)\b", open(f"{TOP}/py/circuitpy_mpconfig.h").read())))

def probe(flags, include_dirs, label):
    with tempfile.TemporaryDirectory() as d:
        src = os.path.join(d, "probe.c")
        with open(src, "w") as f:
            f.write('#include "py/mpconfig.h"\n#include <stdio.h>\nint main(void) {\n')
            for n in names:
                f.write(f'#if defined({n})\n  if (__builtin_constant_p((long long)({n}) + 0)) printf("{n}=%lld\\n", (long long)({n}));\n'
                        f'  else printf("{n}=?\\n");\n#else\n  printf("{n}=undef\\n");\n#endif\n')
            f.write("  return 0;\n}\n")
        out = os.path.join(d, "probe.wasm")
        r = subprocess.run([f"{WASI}/bin/clang", "--target=wasm32-wasip1", *flags, *[f"-I{x}" for x in include_dirs],
                            "-Wno-everything", "-o", out, src], cwd=PORT, capture_output=True, text=True)
        if r.returncode:
            # A setting whose value isn't a number (a string, a function-like
            # macro) can't be printed this way; drop the lines it breaks.
            bad = set(re.findall(r"(MICROPY_[A-Z0-9_]+)", r.stderr))
            if not bad:
                sys.exit(f"{label} probe failed:\n{r.stderr[:2000]}")
            names[:] = [n for n in names if n not in bad]
            return probe(flags, include_dirs, label)
        js = f"import {{WASI}} from 'node:wasi'; import fs from 'node:fs'; const w=new WASI({{version:'preview1'}});" \
             f"const i=await WebAssembly.instantiate(await WebAssembly.compile(fs.readFileSync('{out}')), w.getImportObject()); w.start(i);"
        res = subprocess.run(["node", "--input-type=module", "-e", js], capture_output=True, text=True)
        return dict(l.split("=", 1) for l in res.stdout.splitlines() if "=" in l)

port_vals = probe(cflags, [], "port")
# The reference: a stand-in port whose mpconfigport.h is circuitpy_mpconfig.h.
ref_dir = tempfile.mkdtemp()
open(os.path.join(ref_dir, "mpconfigport.h"), "w").write(
    '#pragma once\n#include <stdint.h>\ntypedef intptr_t mp_int_t;\ntypedef uintptr_t mp_uint_t;\ntypedef long mp_off_t;\n'
    '#define MICROPY_HW_BOARD_NAME "ref"\n#define MICROPY_HW_MCU_NAME "ref"\n'
    '#define INTERNAL_FLASH_FILESYSTEM (1)\n'                    # a board must pick one; it doesn't change MICROPY_*
    '#define CIRCUITPY_MIN_GCC_VERSION (0)\n'                    # the probe is built with clang
    '#include "py/circuitpy_mpconfig.h"\n')
open(os.path.join(ref_dir, "mpconfigboard.h"), "w").write("#pragma once\n")
ref_flags = [f for f in cflags if f.startswith("-DCIRCUITPY_") and not f.startswith("-DCIRCUITPY_FULL_BUILD")]
ref_flags += [f"-DCIRCUITPY_FULL_BUILD={full}", f"-I{ref_dir}", f"-I{TOP}", f"-I{PORT}/{build}"]
ref_vals = probe(ref_flags, [], "reference")

rows = [(n, port_vals.get(n, "?"), ref_vals.get(n, "?")) for n in names]
diff = [r for r in rows if r[1] != r[2]]
print(f"{board} ({variant}), CircuitPython reference with CIRCUITPY_FULL_BUILD={full}: "
      f"{len(rows)} settings compared, {len(diff)} differ")
for n, p, r in (rows if show_all else diff):
    print(f"  {n:48s} port {p:>6s}   circuitpython {r:>6s}")
