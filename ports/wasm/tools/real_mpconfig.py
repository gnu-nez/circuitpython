#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""A real CircuitPython board's MICROPY_* settings, from its real port's own configuration: the board's compiler flags
(from the port's make files, as `make` would pass them: -D and -I), and py/mpconfig.h preprocessed through the port's
mpconfigport.h and the board's mpconfigboard.h (clang -E -dM; an empty stub stands in for each SDK header the build machine
hasn't, none of which define MICROPY_*), each setting's value evaluated from the macro dump.  The reference for
tools/audit_mpconfig.py --real: CircuitPython's shared header alone (its stand-in reference) misses what the ports set
themselves (atmel-samd's SAMD21 settings, nordic's sys.stdout.buffer, ...) and so would every ROM-level default.

    python3 tools/real_mpconfig.py BOARD PORT [NAME,NAME,...]      prints NAME=value (a number, ? or undef)
"""
import os, re, subprocess, sys, tempfile, warnings

warnings.simplefilter("ignore", SyntaxWarning)    # (an expression like (1)(2), a function-like macro's use, is '?')

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOP = os.path.dirname(os.path.dirname(HERE))
WASI = os.environ.get("WASI_SDK", os.path.expanduser("~/.local/bin/wasi-sdk-34.0-x86_64-linux"))


def real_flags(board, port):
    pdir = os.path.join(TOP, "ports", port)
    with tempfile.NamedTemporaryFile("w", suffix=".mk", delete=False) as f:
        f.write("print-cflags:\n\t@echo $(CFLAGS)\n")
    out = subprocess.run(["make", "-f", "Makefile", "-f", f.name, f"BOARD={board}", "print-cflags"], cwd=pdir,
                         capture_output=True, text=True).stdout
    os.unlink(f.name)
    flags = []
    for t in out.split():
        if t.startswith("-D"):
            flags.append(t)
        elif t.startswith("-I"):
            p = t[2:]
            flags.append("-I" + (p if os.path.isabs(p) else os.path.normpath(os.path.join(pdir, p))))
    return flags + [f"-I{pdir}", f"-I{os.path.join(pdir, 'boards', board)}", f"-I{TOP}",
                    "-DCIRCUITPY_MIN_GCC_VERSION=0"]          # (its GCC check: the dump is made with clang)


def macro_dump(board, port):
    flags = real_flags(board, port)
    with tempfile.TemporaryDirectory() as d:
        stubs = os.path.join(d, "stubs")
        os.makedirs(stubs)
        src = os.path.join(d, "ref.c")
        open(src, "w").write('#include "py/mpconfig.h"\n')
        for _ in range(60):
            r = subprocess.run([f"{WASI}/bin/clang", "--target=wasm32-wasip1", "-E", "-dM", *flags, f"-I{stubs}", src],
                               capture_output=True, text=True)
            m = re.search(r"fatal error: '([^']+)' file not found", r.stderr)
            if not m:
                break
            p = os.path.join(stubs, m.group(1))
            os.makedirs(os.path.dirname(p), exist_ok=True)
            open(p, "w").close()
    defs = {}
    for line in r.stdout.splitlines():
        m = re.match(r"#define ([A-Za-z_][A-Za-z0-9_]*)(\([^)]*\))?(?: (.*))?$", line)
        if m and not m.group(2):
            defs[m.group(1)] = (m.group(3) or "").strip()
    return defs


def ternaries(e):
    """C's a ? b : c as Python's (b if a else c), innermost parentheses first."""
    def tern(x):
        if "?" not in x:
            return x
        i = x.index("?")
        depth, j = 0, None
        for k, ch in enumerate(x[i + 1:], i + 1):
            if ch == "?":
                depth += 1
            elif ch == ":":
                if depth == 0:
                    j = k
                    break
                depth -= 1
        if j is None:
            return x
        return f"(({tern(x[i + 1:j])}) if ({x[:i]}) else ({tern(x[j + 1:])}))"
    groups = []
    while True:
        m = re.search(r"\(([^()]*)\)", e)
        if not m:
            break
        groups.append(tern(m.group(1)))
        e = e[:m.start()] + f"__g{len(groups) - 1}__" + e[m.end():]
    e = tern(e)
    while "__g" in e:
        e = re.sub(r"__g(\d+)__", lambda m: "(" + groups[int(m.group(1))] + ")", e)
    return e


def value(defs, name, depth=0):
    """A setting's value as the preprocessor would compute it in #if: a number, '?' (not a number), or 'undef'."""
    if name not in defs:
        return "undef"
    if depth > 40:
        return "?"
    expr = defs[name]
    if expr == "":
        return "?"

    def sub(m):
        w = m.group(0)
        if w in ("and", "or", "not"):
            return w
        if w in defs:
            v = value(defs, w, depth + 1)
            return "(" + v + ")" if re.fullmatch(r"-?\d+", v) else "__x__"
        return "0"                                   # an undefined identifier is 0 in #if
    # (sizeof: CircuitPython's microcontrollers here are all 32-bit: a word, a pointer, mp_uint_t are 4 bytes)
    expr = re.sub(r"sizeof\s*\([^()]*\)", "4", expr)
    e = re.sub(r"\b(0x[0-9a-fA-F]+|\d+)[uUlL]*\b", lambda m: str(int(m.group(1), 0)), expr)
    e = e.replace("&&", " and ").replace("||", " or ")
    e = re.sub(r"!(?!=)", " not ", e)
    e = re.sub(r"\b[A-Za-z_][A-Za-z0-9_]*\b", sub, e)
    if "__x__" in e or not re.fullmatch(r"[\d\s()+\-*/%<>=!&|^~?:]*|.*\b(and|or|not)\b.*", e):
        return "?"
    e = ternaries(e)
    if not re.fullmatch(r"(?:[\d\s()+\-*/%<>=!&|^~]|\band\b|\bor\b|\bnot\b|\bif\b|\belse\b)*", e):
        return "?"
    try:
        v = eval(e.replace("/", "//"), {"__builtins__": {}})
        return str(int(v))
    except Exception:
        return "?"


if __name__ == "__main__":
    board, port = sys.argv[1], sys.argv[2]
    defs = macro_dump(board, port)
    names = sys.argv[3].split(",") if len(sys.argv) > 3 else sorted(n for n in defs if n.startswith("MICROPY_"))
    for n in names:
        print(f"{n}={value(defs, n)}")
