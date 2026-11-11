# CircuitPython-compatible WASM Port, mkIII

**The following discusses an independent project that is not an official
CircuitPython port. Though it aspires to provide true port quality, it is
currently an experimental work-in-progress and not officially supported or
maintained.**

CircuitPython running in the browser and Node.js via WebAssembly.

## Quick start

Eleven simulated boards and a generic one run on one page, in Node.js tests,
and through an MCP server: the Adafruit MagTag, Circuit Playground Express
and Bluefruit, PyPortal and PyPortal Titano, Feather RP2040 RFM95/RFM69,
Pimoroni's Galactic, Cosmic and Stellar Unicorns, and the Raspberry Pi
Pico 2 W.

From the repository root, with [wasi-sdk](https://github.com/WebAssembly/wasi-sdk/releases)
34 and [binaryen](https://github.com/WebAssembly/binaryen/releases) 133 (`wasm-opt`):

```bash
make -C mpy-cross
cd ports/wasm
make VARIANT=browser submodules
make VARIANT=browser BOARD=adafruit_magtag_2.9_grayscale submodules
make VARIANT=browser BOARD=adafruit_magtag_2.9_grayscale WASI_SDK=/path/to/wasi-sdk-34.0 WASM_OPT=/path/to/wasm-opt
python3 -m http.server 8000        # then open http://localhost:8000/board.html
```

The archive this port comes with has a full walkthrough (`WALKTHROUGH.md`)
and a script that builds and tests every target (`scripts/build_from_scratch.sh`).

## Build targets

Each target builds into the folder `board.html` and the MCP server look for:

| Target | `make` arguments | Build folder |
|--------|------------------|--------------|
| Generic board (Node CLI) | `VARIANT=standard BUILD=build-standard-sdk34` | `build-standard-sdk34` |
| Generic board (display) | `VARIANT=browser BUILD=build-browser-sdk34` | `build-browser-sdk34` |
| A board | `VARIANT=browser BOARD=<board>` (the CPX: `VARIANT=standard`) | `build-<board>-<variant>` |
| A debug build (breakpoints) | add `DEBUGGER=1 BUILD=build-<board>-debug` | `build-<board>-debug` |

Boards: `adafruit_magtag_2.9_grayscale`, `circuitplayground_express`,
`circuitplayground_bluefruit`, `adafruit_pyportal`, `adafruit_pyportal_titano`,
`pimoroni_galactic_unicorn`, `pimoroni_cosmic_unicorn`, `pimoroni_stellar_unicorn`,
`adafruit_feather_rp2040_rfm` (also the RFM69 Feather on the page),
`raspberry_pi_pico2_w` (an RP2350A: chips/rp2350, with the CYW43439's LED,
SMPS_MODE and VBUS_SENSE as CYW0-CYW2).  Run
`make ... submodules` with a board's arguments before its first build.
Changing a module setting rebuilds what depends on it by itself.

## Logic analyzer

Every board's page has a **Logic analyzer** card: up to four probes on the board's pins, their traces over time, and the bytes on its buses decoded. Clip a probe on by clicking a signal in the **Wiring** card (or pick a pin in the analyzer); recording starts with the first probe and keeps the last 10 seconds. Probing an I2C SDA, or an SPI MOSI or MISO, shows its clock (SCL, SCK) under it. **Zoom** with the buttons or the mouse wheel, **drag** to pan, **Fit** for the whole recording, **Live** to follow the newest; a **trigger** (a rising or falling edge on a channel, or an I2C address) stops the view at the event. Decoding: I2C (S, the address and R/W, A/N, data, Sr, P), SPI bytes, UART characters, NeoPixel colours.

Through MCP: `analyzer` (start, stop, clear, status: which buses the program set up), and `trace` (for pins by name, such as `SDA` or `LED`, or GPIO number: each one's role and notes, then a one-line-per-operation summary, the decoded spans, or the edges).

**What a trace can be trusted for** (each shown as a note under the trace when it applies):

- **Bus lines are drawn from each operation, not captured.** The simulator hands its device models whole operations (an I2C transaction, an SPI transfer, NeoPixel data, UART bytes), not wire edges; the analyzer records those and draws the lines at the bus's bit rate (`hw.i2c_bus`, `hw.spi_bus` say what the program set up). Every address, byte and ACK is exact, and when each operation started; the timing inside one is nominal, and clock stretching, glitches and rise times aren't modelled.
- **A plain pin's changes are real, timed as the simulator makes them.** Sleeps are real time, but code between two changes runs at the simulator's speed, not the chip's; in a browser the clock is coarsened (about 0.1 ms unless the page is cross-origin isolated).
- **Not captured yet:** pins driven by an rp2pio state machine, the 8-bit parallel display bus, and the IR carrier inside each mark (the marks and spaces are exact). These say "not captured" rather than show a flat line.
- **A hatched band** means more edges than the view can draw: zoom in to see each one (the recording has them all).

## Release and debug-info builds

Every build makes two files in its build folder, from the same link:

| File | What it is | Size (the Galactic Unicorn's) |
| --- | --- | --- |
| `circuitpython.wasm` | **The release build**: optimized, the C debug information (DWARF) and the function names stripped. What the page, MCP and every test load. | ~690 KB |
| `circuitpython.debuginfo.wasm` | **The same with the C debug information** (and function names) kept, for debugging the port's C code. | ~1,160 KB |

The linker's own output stays beside them as `circuitpython.linked.wasm`, the source of both. To debug the port's C code in a browser, open the page on the debug-info build, `board.html?board=<id>&wasm=<build folder>/circuitpython.debuginfo.wasm`; in Chrome or Edge, the "C/C++ DevTools Support (DWARF)" extension then shows the C sources, breakpoints and variables in the developer tools, and a crash's stack trace names the C functions. Debugging Python (`?debug`, VS Code) doesn't need it: that works in the VM, on the release build of a `DEBUGGER=1` board. `WASM_OPT=none` skips optimizing: `circuitpython.wasm` is then the linker's output, debug information and all.

## Tests

```bash
sim_tests/run_all.sh build-standard-sdk34                       # the generic board
sim_tests/boards/adafruit_magtag_2.9_grayscale/run_all_panels.sh
sim_tests/run_all.sh build-<board>-browser sim_tests/boards/<board>
node sim_tests/repl/test_repl_input.mjs                         # and the other sim_tests/**/test_*.mjs
(cd mcp && npm install && node test_mcp.mjs)                    # the MCP server
```

Some Node tests use Adafruit's library bundle: set `CPWASM_BUNDLE_LIB` to
its `lib/` folder.  `sim_tests/browser/magtag_page.mjs` drives the page in
Chromium (Electron and Playwright).

## Architecture

```
JS runtime (host)
  └─ wasm layer (ALL port-specific C code)
      └─ CircuitPython (supervisor/shared/, shared-bindings/, shared-module/)
          └─ MicroPython VM (py/)
              └─ Python (code.py)
```

The JS runtime acts as a **coprocessor** — it handles DOM events,
canvas rendering, serial I/O, and external hardware bridges while the
VM runs Python bytecode in WASM.  Communication uses shared linear
memory (MEMFS) with dirty flags and an event ring.

See `design/wasm-layer.md` and `design/js-coprocessor.md` for details.

## Pausing where the VM can't (JSPI)

The page and the hosts run the VM a frame at a time, pausing it between frames. Inside Python
that C called (a generator a `for` loop drives, `__init__`, a property, `sorted(key=)`) the VM
can't pause, so a `time.sleep()` there used to hold the whole board until it ended. Where the
JavaScript engine has JSPI (Chrome and Edge 137+, Node 25+), the port now suspends the whole
WebAssembly stack there instead (`hw.suspend`, `js/jspi.mjs`), a frame at a time, while the
device models, the console and the page go on. Elsewhere (Safari, Node 22) it busy-waits as
before. `?jspi=0` on the page turns it off.

## Key files

| File | Purpose |
|------|---------|
| `board.html` | The page: a board picker, each board's view and controls, the editor and console |
| `js/board.mjs` | The JS host: loads a build, runs frames, the drive, the serial console |
| `js/worker/` | The page's default mode: the VM and the device models in a worker |
| `js/bus.mjs` | The hardware bus: pins, I2C, SPI, UART, PWM between C and the device models |
| `js/boards/` | Each board's devices and wiring (`index.mjs` lists the boards) |
| `js/devices/` | The device models: e-paper, displays, sensors, radios, NeoPixels, ... |
| `js/ui/` | The page's board views and cards |
| `js/wasi.js` | The in-memory WASI file system (optionally kept in IndexedDB) |
| `mcp/` | The MCP server: AI assistants drive simulated boards, or a page |
| `sim_tests/` | The tests and the Learning Guide survey |
| `port/main.c` | port_init / port_frame / hal_init / hal_frame |
| `port/port_memory.h` | port_memory_t: one struct owns all port state |
| `mpconfigboard.h`, `boards/<board>/` | CIRCUITPY_* feature flags, each board's settings, pins and `board.c` |

## Variants

Both variants share the same hardware modules (digitalio, analogio,
busio, etc.).  The only difference is the display pipeline.  Boards build
on one of them.

| Variant | Size (generic) | Display | Use case |
|---------|----------------|---------|----------|
| standard | ~0.9 MB | No | Node.js CLI and tests |
| browser | ~1.0 MB | framebufferio + terminalio | The page, boards with displays |

## Hardware simulation

The C side is the chip: each board's own `board.c` and `pins.c` and
CircuitPython's real drivers.  Everything else on the board is a JS device
model attached to the hardware bus (`js/bus.mjs`); pin changes and bus
transactions cross synchronously (`port/hw_imports.h`).  Pin state lives in
WASM linear memory as flat slots the host reads and writes.

## Filesystem

The port uses WASI POSIX filesystem calls (`fd_read`, `fd_write`,
etc.) backed by an in-memory filesystem (`wasi.js`). The
`/CIRCUITPY/` drive is optionally persisted to IndexedDB across
browser page reloads. No block device or FAT filesystem is used.

## Credits

- **The port** began as johnnohj's CircuitPython WebAssembly port
  (https://github.com/johnnohj/circuitpython, branch `browser-board`, commit
  `5c06c20`), imported unchanged as its first commit and credited to him: the
  frame-budgeted VM that pauses and resumes, the supervisor, the
  `common-hal` modules on memory-mapped state, the JavaScript host
  (`js/board.mjs`, the WASI filesystem, the display, `jsffi`), the variants
  and the design notes.  His two fixes to CircuitPython's core (the REPL's
  `parse_compile_execute` call, `terminalio`'s nested function) come first in
  the series too.
- **Ideas from cp-desktop-lab** (https://github.com/MakerClassCZ/cp-desktop-lab,
  Vladimir Smitka, MIT), reimplemented here, no code copied: the Learning Guide
  survey's method (`sim_tests/survey/survey.mjs`, after its
  `tools/survey_learning_guides.py`), an MCP server for the simulator (after
  its `cp_mcp.py`), auto-attaching an I2C chip when a program looks for it,
  and a VS Code debugger through the Debug Adapter Protocol.
- **Board artwork** from Adafruit's Fritzing library (CC BY-SA 3.0), each
  credited in its board's `art/README.md`.
- **Pimoroni's** PIO program, bitstream layout and gamma table for the
  Unicorns (MIT), in `galactic_unicorn.py` and `unicornmatrix`.
