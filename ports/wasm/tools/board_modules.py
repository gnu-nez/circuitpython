#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""A build's modules.json: what the simulated board has without anything in /lib, for the library installer (D35:
js/libinstall.mjs) to tell what a program's imports need: the modules registered in C (genhdr/moduledefs.h, as
tools/compare_modules.sh reads them) and the frozen ones (frozen_mpy: modules and packages).

    python3 tools/board_modules.py BUILD_DIR          (writes BUILD_DIR/modules.json; from ports/wasm)
"""
import json, os, re, sys

build = sys.argv[1]
defs = open(os.path.join(build, 'genhdr/moduledefs.h')).read()
builtin = sorted({n.replace('_dot_', '.') for n in re.findall(r'MP_QSTR_([A-Za-z0-9_]+)\)', defs)})
fz = os.path.join(build, 'frozen_mpy')
frozen = sorted({n[:-4] if n.endswith('.mpy') else n for n in os.listdir(fz)}) if os.path.isdir(fz) else []
out = {'builtin': builtin, 'frozen': frozen}
with open(os.path.join(build, 'modules.json'), 'w') as f:
    json.dump(out, f, indent=1)
print(f'{build}/modules.json: {len(builtin)} built in, {len(frozen)} frozen')
