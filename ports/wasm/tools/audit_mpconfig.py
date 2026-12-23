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
WASI = os.environ.get("WASI_SDK", os.path.expanduser("~/.local/bin/wasi-sdk-34.0-x86_64-linux"))
board, variant, full = sys.argv[1], sys.argv[2], sys.argv[3]
show_all = "--all" in sys.argv
# (--real BOARD PORT: the real board, for the settings CircuitPython sets in its make files)
real = sys.argv[sys.argv.index("--real") + 1:sys.argv.index("--real") + 3] if "--real" in sys.argv else None

# The board's compiler flags, from the qstr preprocessing command make would run.
build = f"build-{board}-{variant}" if board != "wasm_browser" else f"build-{variant}"
cmd = subprocess.run(["make", "-B", "-n", f"VARIANT={variant}", f"BOARD={board}", f"WASI_SDK={WASI}",
                      f"{build}/py/obj.o"], cwd=PORT, capture_output=True, text=True).stdout
line = next(l for l in cmd.splitlines() if "makeqstrdefs.py pp" in l and " cflags " in l)
cflags = shlex.split(line.split(" cflags ", 1)[1].split(" cxxflags ")[0].split(" sources ")[0])
cflags = [f for f in cflags if not f.startswith("-M")]

names = sorted(set(re.findall(r"#define (MICROPY_[A-Z0-9_]+)\b", open(f"{TOP}/py/circuitpy_mpconfig.h").read())))
# (--names A,B: compare these settings too, through the same reference: a setting circuitpy_mpconfig.h doesn't name, whose
# value on a board is MicroPython's default, py/mpconfig.h's, at CircuitPython's ROM level)
if "--names" in sys.argv:
    names = sorted(set(names) | set(sys.argv[sys.argv.index("--names") + 1].split(",")))

# With --real, the reference is the real board's own configuration (tools/real_mpconfig.py: its port's headers and make
# flags), and every setting py/mpconfig.h defines is compared, not only those circuitpy_mpconfig.h names: CircuitPython
# leaves most to MicroPython's defaults at its ROM level, and the ports set some themselves.  (The VERSION settings are
# left out: a real build generates its version, genhdr/mpversion.h, which the reference can't.)
if real:
    sys.path.insert(0, os.path.join(PORT, "tools"))
    import real_mpconfig
    real_defs = real_mpconfig.macro_dump(real[0], real[1])
    allnames = set(re.findall(r"^#define (MICROPY_[A-Z0-9_]+)", open(f"{TOP}/py/mpconfig.h").read(), re.M))
    allnames |= set(re.findall(r"^CFLAGS \+= -D(MICROPY_[A-Z0-9_]+)=", open(f"{TOP}/py/circuitpy_mpconfig.mk").read(), re.M))
    names[:] = sorted((set(names) | allnames) - {n for n in allnames | set(names) if n.startswith("MICROPY_VERSION")})

def probe(flags, include_dirs, label, names=names):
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
            bad = set(re.findall(r"((?:MICROPY|CIRCUITPY)_[A-Z0-9_]+)", r.stderr))
            if not bad:
                sys.exit(f"{label} probe failed:\n{r.stderr[:2000]}")
            names[:] = [n for n in names if n not in bad]
            return probe(flags, include_dirs, label, names)
        js = f"import {{WASI}} from 'node:wasi'; import fs from 'node:fs'; const w=new WASI({{version:'preview1'}});" \
             f"const i=await WebAssembly.instantiate(await WebAssembly.compile(fs.readFileSync('{out}')), w.getImportObject()); w.start(i);"
        res = subprocess.run(["node", "--input-type=module", "-e", js], capture_output=True, text=True)
        return dict(l.split("=", 1) for l in res.stdout.splitlines() if "=" in l)

port_vals = probe(cflags, [], "port")
# The reference: a stand-in port whose mpconfigport.h is circuitpy_mpconfig.h.
ref_dir = tempfile.mkdtemp()
import atexit, shutil
atexit.register(shutil.rmtree, ref_dir, True)   # (it was left in the temp directory, one a board each run: 2026-11-28)
open(os.path.join(ref_dir, "mpconfigport.h"), "w").write(
    '#pragma once\n#include <stdint.h>\ntypedef intptr_t mp_int_t;\ntypedef uintptr_t mp_uint_t;\ntypedef long mp_off_t;\n'
    '#define MICROPY_HW_BOARD_NAME "ref"\n#define MICROPY_HW_MCU_NAME "ref"\n'
    '#define INTERNAL_FLASH_FILESYSTEM (1)\n'                    # a board must pick one; it doesn't change MICROPY_*
    '#define CIRCUITPY_MIN_GCC_VERSION (0)\n'                    # the probe is built with clang
    '#include "py/circuitpy_mpconfig.h"\n')
open(os.path.join(ref_dir, "mpconfigboard.h"), "w").write("#pragma once\n")
# The reference gets the port's final CIRCUITPY_* values, after all its headers (mpconfigboard.h sets many:
# CIRCUITPY_RE, ...), not only the -D flags on the command line: with only those, a setting tied to a
# header's flag came out 0 on both sides and the two were called equal (re's match groups, 2026-11-17).
circ_names = sorted(set(re.findall(r"\b(CIRCUITPY_[A-Z0-9_]+)\b", open(f"{TOP}/py/circuitpy_mpconfig.h").read())) - {"CIRCUITPY_FULL_BUILD"})
port_circ = probe(cflags, [], "port (CIRCUITPY_*)", circ_names)
ref_flags = [f"-D{n}={v}" for n, v in sorted(port_circ.items()) if re.fullmatch(r"-?\d+", v) and n != "CIRCUITPY_FULL_BUILD"]
# (CircuitPython's ports choose their long ints in their make files, as LONGINT_IMPL_MPZ and the like, which
# circuitpy_mpconfig.h turns into MICROPY_LONGINT_IMPL: the reference gets the port's choice so.)
ref_flags += [{"0": "-DLONGINT_IMPL_NONE", "1": "-DLONGINT_IMPL_LONGLONG", "2": "-DLONGINT_IMPL_MPZ"}.get(port_vals.get("MICROPY_LONGINT_IMPL", "2"), "-DLONGINT_IMPL_MPZ")]
ref_flags += [f"-DCIRCUITPY_FULL_BUILD={full}", f"-I{ref_dir}", f"-I{TOP}", f"-I{PORT}/{build}"]
ref_vals = ({n: real_mpconfig.value(real_defs, n) for n in names} if real
            else probe(ref_flags, [], "reference"))

rows = [(n, port_vals.get(n, "?"), ref_vals.get(n, "?")) for n in names]

# Settings CircuitPython sets in its make files (py/circuitpy_mpconfig.mk: CFLAGS += -DMICROPY_X=$(MICROPY_X), as
# MICROPY_PY_ASYNC_AWAIT ?= CIRCUITPY_FULL_BUILD and the chain from it to MICROPY_PY_SELECT_SELECT): circuitpy_mpconfig.h
# never names them, so the reference above can't see them.  The real board's values from its port's own make files (as
# tools/compare_modules.sh evaluates its CIRCUITPY_* settings), the port's from its compiler flags as above.
mk_names = sorted(set(re.findall(r"^CFLAGS \+= -D(MICROPY_[A-Z0-9_]+)=", open(f"{TOP}/py/circuitpy_mpconfig.mk").read(), re.M)) - set(names))
if real and mk_names and False:                           # (with --real the reference has them already)
    with tempfile.NamedTemporaryFile("w", suffix=".mk", delete=False) as pf:
        pf.write("print-micropy:\n\t@$(foreach v," + " ".join(mk_names) + ",echo \"$(v)=$($(v))\";)\n")
    out = subprocess.run(["make", "-f", "Makefile", "-f", pf.name, f"BOARD={real[0]}", "print-micropy"],
                         cwd=f"{TOP}/ports/{real[1]}", capture_output=True, text=True).stdout
    os.unlink(pf.name)
    real_mk = dict(l.split("=", 1) for l in out.splitlines() if "=" in l)
    port_mk = probe(cflags, [], "port (make-set MICROPY_*)", mk_names)
    rows += [(n, port_mk.get(n, "?"), real_mk.get(n, "?").strip() or "?") for n in mk_names]
diff = [r for r in rows if r[1] != r[2]]
print(f"{board} ({variant}), CircuitPython reference with CIRCUITPY_FULL_BUILD={full}: "
      f"{len(rows)} settings compared, {len(diff)} differ")
for n, p, r in (rows if show_all else diff):
    print(f"  {n:48s} port {p:>6s}   circuitpython {r:>6s}")
