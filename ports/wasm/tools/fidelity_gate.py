#!/usr/bin/env python3
# This file is part of the CircuitPython project: https://circuitpython.org
# SPDX-License-Identifier: MIT
#
# The fidelity gate: each simulated board against its real CircuitPython firmware, so a difference can't
# creep in unnoticed.  For every board:
#   * its modules (tools/compare_modules.sh: CircuitPython's own make files, the real board's settings,
#     against the build's registered modules): a setting CircuitPython has bindings for (shared-bindings/
#     <name>) that the real board has on and the build hasn't, counting the build's frozen Python
#     stand-ins as present; and a module the build has that the real board's settings leave off;
#   * its MicroPython settings (tools/audit_mpconfig.py, with the real board's CIRCUITPY_FULL_BUILD).
# Every difference must be in sim_tests/fidelity/accepted.txt, with a reason, or the gate fails; an
# accepted entry that no longer happens is reported, so the list can't go stale.  Lines there:
#     board|kind|name|reason          kind: missing (the real board has it, the build not), extra (the
#                                     build has it, the real board not), setting (a MICROPY_* differs),
#                                     frozen-extra (a library frozen here and not into the real firmware: a
#                                     program finds it here with nothing in /lib), frozen-missing (frozen into
#                                     the real firmware, not here); the stand-ins for C modules the real
#                                     board has built in (pulseio, _bleio, ...) aren't libraries;
#                                     board * for every board.
#   tools/fidelity_gate.py [board ...]     (from ports/wasm, after building the boards)
import os, re, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))      # ports/wasm
TOP = os.path.dirname(os.path.dirname(HERE))
BOARDS = {   # simulated board: (build folder, variant, the real board, its CircuitPython port)
    'adafruit_magtag_2.9_grayscale': ('build-adafruit_magtag_2.9_grayscale-browser', 'browser', 'adafruit_magtag_2.9_grayscale', 'espressif'),
    'adafruit_pyportal': ('build-adafruit_pyportal-browser', 'browser', 'pyportal', 'atmel-samd'),
    'adafruit_pyportal_titano': ('build-adafruit_pyportal_titano-browser', 'browser', 'pyportal_titano', 'atmel-samd'),
    'circuitplayground_express': ('build-circuitplayground_express-standard', 'standard', 'circuitplayground_express', 'atmel-samd'),
    'circuitplayground_bluefruit': ('build-circuitplayground_bluefruit-browser', 'browser', 'circuitplayground_bluefruit', 'nordic'),
    'adafruit_feather_rp2040_rfm': ('build-adafruit_feather_rp2040_rfm-browser', 'browser', 'adafruit_feather_rp2040_rfm', 'raspberrypi'),
    'pimoroni_galactic_unicorn': ('build-pimoroni_galactic_unicorn-browser', 'browser', 'pimoroni_galactic_unicorn', 'raspberrypi'),
    'pimoroni_cosmic_unicorn': ('build-pimoroni_cosmic_unicorn-browser', 'browser', 'pimoroni_cosmic_unicorn', 'raspberrypi'),
    'pimoroni_stellar_unicorn': ('build-pimoroni_stellar_unicorn-browser', 'browser', 'pimoroni_stellar_unicorn', 'raspberrypi'),
    'adafruit_fruit_jam': ('build-adafruit_fruit_jam-browser', 'browser', 'adafruit_fruit_jam', 'raspberrypi'),
    'raspberry_pi_pico2_w': ('build-raspberry_pi_pico2_w-browser', 'browser', 'raspberry_pi_pico2_w', 'raspberrypi'),
    'raspberry_pi_pico2': ('build-raspberry_pi_pico2-browser', 'browser', 'raspberry_pi_pico2', 'raspberrypi'),
}
RENAMED = {'busdevice': 'adafruit_bus_device', 'pixelmap': '_pixelmap', 'pixelbuf': 'adafruit_pixelbuf', 'future': '__future__',
           'bleio': '_bleio', 'eve': '_eve', 'usb_host': 'usb_host', 'pyusb': 'usb'}
# (The settings whose module is named otherwise, as CircuitPython's py/circuitpy_defns.mk maps them, each known here:
# by RENAMED, or by the leading '_' that is_module tries.  CIRCUITPY_PYUSB's usb wasn't, until 2026-11-22: the real
# boards' pyusb was taken for a feature, so usb went unreported as missing, and the simulator's for extra.
# defns_renames_unknown() finds any CircuitPython adds; main() fails on one.)


def defns_renames_unknown():
    s = open(os.path.join(TOP, 'py', 'circuitpy_defns.mk')).read()
    pairs = re.findall(r'ifeq \(\$\(CIRCUITPY_([A-Z0-9_]+)\),1\)\s*\nSRC_PATTERNS \+= ([A-Za-z0-9_]+)/%', s)
    known_settings = {'bleio_native'}      # (the native _bleio: its module's setting is CIRCUITPY_BLEIO, in RENAMED)
    return [(f, d) for f, d in pairs if f.lower() != d and f.lower() not in known_settings
            and RENAMED.get(f.lower()) != d and d != '_' + f.lower()]
PORT_INTERNAL = re.compile(r'^(_sim\w*|_logic|__main__|\w+_dot_\w+)$')


def accepted_list():
    out = []
    with open(os.path.join(HERE, 'sim_tests/fidelity/accepted.txt')) as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith('#'):
                continue
            board, kind, name, reason = (line.split('|', 3) + [''] * 4)[:4]
            if not reason.strip():
                sys.exit(f'accepted.txt: no reason given: {line}')
            out.append((board, kind, name))
    return out


def is_module(setting, port=None):
    """A CIRCUITPY_* setting that's a module (CircuitPython has bindings for it), not a feature.  A port's own
    modules have their bindings in ports/<port>/bindings (picodvi, rp2pio, cyw43, the esp* modules, samd): they
    were taken for features, and never compared (picodvi on the RP2350 boards went unseen)."""
    name = RENAMED.get(setting, setting)
    dirs = [os.path.join(TOP, 'shared-bindings', name), os.path.join(TOP, 'shared-bindings', '_' + setting)]
    if port:
        dirs += [os.path.join(TOP, 'ports', port, 'bindings', name), os.path.join(TOP, 'ports', port, 'bindings', '_' + setting)]
    return any(os.path.isdir(d) for d in dirs)


def frozen(build):
    d = os.path.join(HERE, build, 'frozen_mpy')
    return {n[:-4] if n.endswith('.mpy') else n for n in os.listdir(d)} if os.path.isdir(d) else set()


PRINT_CIRCUITPY = 'print-circuitpy:\n\t@$(foreach v,$(sort $(filter CIRCUITPY_%,$(.VARIABLES))),echo "$(v)=$($(v))";)\n'


def make_probe(port, real, rules, goal):
    """make, in a real port's folder for one of its boards, with these rules added (a probe file in the temp
    directory, removed after: a fixed name there was left behind by every run)."""
    fd, mk = tempfile.mkstemp(prefix='fidelity-', suffix='.mk')
    try:
        with os.fdopen(fd, 'w') as f:
            f.write(rules)
        return subprocess.run(['make', '-f', 'Makefile', '-f', mk, f'BOARD={real}', goal], cwd=os.path.join(TOP, 'ports', port),
                              capture_output=True, text=True)
    finally:
        os.remove(mk)


def real_frozen_libraries(real, port):
    """The modules a real board's firmware freezes: each of its port's FROZEN_MPY_DIRS (from its make files), the
    top-level modules and packages there (as CircuitPython's freezing takes them: not docs, examples, tests, setup.py,
    conf.py)."""
    r = make_probe(port, real, 'print-frozen:\n\t@echo "FROZEN=$(FROZEN_MPY_DIRS)"\n', 'print-frozen')
    m = re.search(r'^FROZEN=(.*)$', r.stdout, re.M)
    names = set()
    for d in (m.group(1).split() if m else []):
        if not os.path.isdir(d):
            continue
        for e in os.listdir(d):
            p = os.path.join(d, e)
            if e.endswith('.py') and e not in ('setup.py', 'conf.py') and os.path.isfile(p):
                names.add(e[:-3])
            elif os.path.isdir(p) and e not in ('docs', 'examples', 'tests') and os.path.isfile(os.path.join(p, '__init__.py')):
                names.add(e)
    return names


def real_settings_on(real, port):
    """The CIRCUITPY_* settings on for a real board (its port's make files): which frozen names are stand-ins."""
    r = make_probe(port, real, PRINT_CIRCUITPY, 'print-circuitpy')
    return {l.split('=')[0][len('CIRCUITPY_'):].lower() for l in r.stdout.splitlines() if l.endswith('=1')}


def real_full_build(real, port):
    r = make_probe(port, real, PRINT_CIRCUITPY, 'print-circuitpy')
    m = re.search(r'^CIRCUITPY_FULL_BUILD=(\d)', r.stdout, re.M)
    return m.group(1) if m else '1'


def board_names(path):
    """The names a board module gives (its pins.c: board_module_globals_table's MP_QSTR_ keys)."""
    try:
        text = open(path).read()
    except OSError:
        return None
    m = re.search(r'board_module_globals_table\[\]\s*=\s*\{(.*?)\n\};', text, re.S)
    body = m.group(1) if m else text
    return set(re.findall(r'MP_ROM_QSTR\(MP_QSTR_(\w+)\)', body))


def board_name_differences(board, real, port):
    """The board module's names against the real board's (pins.c): found 2026-11-19, the Unicorns lacked the
    Pico W's LED, SMPS_MODE and VBUS_SENSE, which modules and settings don't show."""
    here = board_names(os.path.join(HERE, 'boards', board, 'pins.c'))
    there = board_names(os.path.join(TOP, 'ports', port, 'boards', real, 'pins.c'))
    if here is None or there is None:
        return []
    return [('board-missing', n) for n in sorted(there - here)] + [('board-extra', n) for n in sorted(here - there)]


def differences(board):
    build, variant, real, port = BOARDS[board]
    if not os.path.isfile(os.path.join(HERE, build, 'genhdr/moduledefs.h')):
        return None
    found = []
    r = subprocess.run([os.path.join(HERE, 'tools/compare_modules.sh'), real, port, build], cwd=HERE, capture_output=True, text=True)
    lines = r.stdout.splitlines()
    here_frozen = frozen(build)
    for name in (lines[1].split() if len(lines) > 1 else []):
        if is_module(name, port) and RENAMED.get(name, name) not in here_frozen and name not in here_frozen:
            found.append(('missing', RENAMED.get(name, name)))
    for name in (lines[3].split() if len(lines) > 3 else []):
        if not PORT_INTERNAL.match(name):
            found.append(('extra', name))
    a = subprocess.run([sys.executable, os.path.join(HERE, 'tools/audit_mpconfig.py'), board, variant,
                        real_full_build(real, port), '--real', real, port], cwd=HERE, capture_output=True, text=True)
    for m in re.finditer(r'^\s+(MICROPY_[A-Z0-9_]+)\s+port\s+(\S+)\s+circuitpython\s+(\S+)', a.stdout, re.M):
        found.append(('setting', m.group(1)))
    if a.returncode and not found:
        found.append(('setting', '(the audit failed: ' + (a.stdout + a.stderr).strip().splitlines()[-1][:120] + ')'))
    # Frozen libraries: what the real firmware freezes against what this build froze; a frozen name that's a C module
    # on the real board (its CIRCUITPY_<NAME> on: _bleio, pulseio, socketpool, ...) is a stand-in, not a library.
    real_libs = real_frozen_libraries(real, port)
    on = real_settings_on(real, port)
    stand_in = lambda n: n.lstrip('_') in on or n in on or RENAMED.get(n, n) in on
    for n in sorted(here_frozen - real_libs):
        if not stand_in(n):
            found.append(('frozen-extra', n))
    for n in sorted(real_libs - here_frozen):
        found.append(('frozen-missing', n))
    found += board_name_differences(board, real, port)
    return found


def main():
    boards = sys.argv[1:] or list(BOARDS)
    acc = accepted_list()
    used, failures = set(), 0
    for f, d in defns_renames_unknown():
        print(f'FAIL CIRCUITPY_{f}\'s module is {d} (py/circuitpy_defns.mk): unknown to the gate (RENAMED, compare_modules.sh)')
        failures += 1
    for board in boards:
        found = differences(board)
        if found is None:
            print(f'SKIP {board}: not built')
            continue
        bad = []
        for kind, name in found:
            hit = [e for e in acc if e[0] in ('*', board) and e[1] == kind and e[2] == name]
            if hit:
                used.update(hit)
            else:
                bad.append((kind, name))
        print(f"{'FAIL' if bad else 'PASS'} {board}: {len(found)} differences, {len(found) - len(bad)} accepted"
              + (f", {len(bad)} not: " + ', '.join(f'{k} {n}' for k, n in bad) if bad else ''))
        for kind, name in bad:
            print(f'    {board}|{kind}|{name}|(why?)')
        failures += bool(bad)
    stale = [e for e in acc if e not in used and (e[0] == '*' or e[0] in boards)]
    for e in stale:
        print(f'NOTE accepted but not seen (stale?): {"|".join(e)}')
    print(f'== {"FAILED" if failures else "all passed"} ({failures} boards with differences not accepted)')
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
