# For every target: each CIRCUITPY_* switch's make value (the -D the make files pass, which
# also decides what is compiled) against the C code's final value (the preprocessor's, after
# every header), from the real compile command for py/argcheck.c.
import os, re, subprocess
W = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))     # ports/wasm
env = dict(os.environ, PATH=(os.environ['VENV'] + '/bin:' if os.environ.get('VENV') else '') + os.environ['PATH'])
T = [('standard', 'build-standard-sdk34', 'VARIANT=standard BUILD=build-standard-sdk34'),
     ('browser', 'build-browser-sdk34', 'VARIANT=browser BUILD=build-browser-sdk34'),
     ('cpx', 'build-circuitplayground_express-standard', 'VARIANT=standard BOARD=circuitplayground_express')]
T += [(b, f'build-{b}-browser', f'VARIANT=browser BOARD={b}') for b in ['adafruit_magtag_2.9_grayscale', 'adafruit_pyportal', 'adafruit_pyportal_titano', 'pimoroni_galactic_unicorn', 'pimoroni_cosmic_unicorn', 'pimoroni_stellar_unicorn', 'adafruit_feather_rp2040_rfm', 'circuitplayground_bluefruit', 'raspberry_pi_pico2_w', 'raspberry_pi_pico2', 'adafruit_fruit_jam']]
T += [('standard-debug', 'build-standard-debug', 'VARIANT=standard DEBUGGER=1 BUILD=build-standard-debug'),
      ('pyportal-debug', 'build-adafruit_pyportal-debug', 'VARIANT=browser BOARD=adafruit_pyportal DEBUGGER=1 BUILD=build-adafruit_pyportal-debug')]
total_bad = 0
ALL = {}
import json, sys
for name, d, args in T:
    obj = f'{d}/py/argcheck.o'
    out = subprocess.run(f'make -n -B V=commands {args} WASI_SDK={os.environ.get("WASI_SDK", os.path.expanduser("~/.local/bin/wasi-sdk-34.0-x86_64-linux"))} WASM_OPT={os.environ.get("WASM_OPT", "wasm-opt")} {obj}',
                         shell=True, cwd=W, env=env, capture_output=True, text=True).stdout
    line = next((l for l in out.split('\n') if f'-o {obj}' in l and 'clang' in l), None)
    if not line: print(name, 'no compile command found'); continue
    line = line.split(' || (')[0]
    make_vals = dict(re.findall(r'-D(CIRCUITPY_[A-Z_0-9]+)=(\S+)', line))
    pp = re.sub(r' -c | -MD | -MF \S+| -o \S+', ' ', line) + ' -dM -E'
    r = subprocess.run(pp, shell=True, cwd=W, env=env, capture_output=True, text=True)
    final = {}
    for m in re.finditer(r'^#define (CIRCUITPY_[A-Z_0-9]+) (.*)$', r.stdout, re.M):
        final[m.group(1)] = m.group(2).strip().strip('()')
    ALL[name] = dict(re.findall(r'^#define (\S+) ?(.*)$', r.stdout, re.M))
    bad = [f'{k}: make {v}, C {final.get(k)}' for k, v in sorted(make_vals.items()) if final.get(k) != v.strip('()')]
    total_bad += len(bad)
    print(f'{name}: {len(make_vals)} switches from make, {len(final)} CIRCUITPY_ macros in C, {len(bad)} disagree' + ('' if r.returncode == 0 else f' (preprocess exit {r.returncode}: {r.stderr[:120]})'))
    for b in bad: print('    ', b)
print('disagreements in all:', total_bad)

out_path = sys.argv[1] if len(sys.argv) > 1 else None
if out_path:
    json.dump(ALL, open(out_path, 'w'), indent=0, sort_keys=True)
    print('saved', out_path, {k: len(v) for k, v in ALL.items()})
