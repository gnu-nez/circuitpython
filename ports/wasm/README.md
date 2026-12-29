# CircuitPython-compatible WASM Port, mkIII

**The following discusses an independent project that is not an official
CircuitPython port. Though it aspires to provide true port quality, it is
currently an experimental work-in-progress and not officially supported or
maintained.**

CircuitPython running in the browser and Node.js via WebAssembly.

## Quick start

Thirteen simulated boards and a generic one run on one page, in Node.js tests,
and through an MCP server: the Adafruit MagTag, Circuit Playground Express
and Bluefruit, PyPortal and PyPortal Titano, Feather RP2040 RFM95/RFM69 and
Fruit Jam, Pimoroni's Galactic, Cosmic and Stellar Unicorns, and the Raspberry
Pi Pico 2 and Pico 2 W.

From the repository root, with [wasi-sdk](https://github.com/WebAssembly/wasi-sdk/releases)
34 and [binaryen](https://github.com/WebAssembly/binaryen/releases) 133 (`wasm-opt`):

```bash
make -C mpy-cross
cd ports/wasm
pip install -r tools/requirements-build.txt     # CircuitPython's generators' packages
tools/fetch_submodules.sh magtag     # the MagTag's submodules (make ... submodules, and lib/mbedtls's two)
make VARIANT=browser BOARD=adafruit_magtag_2.9_grayscale WASI_SDK=/path/to/wasi-sdk-34.0 WASM_OPT=/path/to/wasm-opt
python3 tools/make_library_index.py --bundle /path/to/adafruit-circuitpython-bundle-py-YYYYMMDD   # optional: the library installer's files
python3 tools/serve.py 8000         # then open http://localhost:8000/board.html
                                    # (it adds the two headers that make the page cross-origin isolated, for
                                    # a precise browser clock in the logic analyzer: about 5 us, not 0.1 ms;
                                    # `python3 -m http.server 8000` serves it too, with the coarser clock;
                                    # add --bind 0.0.0.0 to open it from other devices, as http.server allows:
                                    # isolated only over https or on localhost, a browser's rule)
```

Every target, and every test, as CI runs them (`.github/workflows/wasm-port.yml`,
once with Node 22 and Electron 33, which have no JSPI, and once with Node 26 and
Electron 45, which have it):

```bash
tools/fetch_submodules.sh            # every target's submodules
for t in $(tools/targets.sh); do      # each target's make arguments and build folder: tools/targets.sh
  make $(tools/targets.sh args $t) WASI_SDK=/path/to/wasi-sdk-34.0 WASM_OPT=/path/to/wasm-opt -j4 || break
done
MCP_TEST=1 ELECTRON_DIR=/path/to/electron tools/run_tests.sh
```

Or in one command, which downloads wasi-sdk 34 and binaryen 133 into `build-tools/` unless `WASI_SDK` and
`WASM_OPT` name yours, and picks up where it left off when run again:

```bash
tools/check_tools.sh                  # first, if you like: can this machine build and test it? (changes nothing)
tools/build_all.sh                    # every target (or name some: tools/build_all.sh magtag cpx)
TESTS=1 MCP_TEST=1 ELECTRON_DIR=/path/to/electron tools/build_all.sh    # and then every test
```

CI builds only when the firmware's inputs changed.  `tools/not_firmware.txt` lists the files no build reads (the
page's JavaScript and HTML, the tests, the docs, the site and download scripts); when the only files that differ from
an earlier run's are those, CI tests that run's builds instead of building again (its summary says which run's, and
the firmware's version names that run's commit).  `python3 tools/firmware_inputs.py --changed origin/wasm-port` says
whether a change needs builds.  Every other file is an input: when unsure, a file stays off the list.  Actions -> wasm
port -> Run workflow, with "Build every target" ticked, builds anyway.

`tools/run_tests.sh` says what the tests need besides Node (a folder with `electron`
and `playwright-core` installed for the page tests, `xvfb-run` on Linux), and keeps
each test's output in `test-results/`.  `tools/setup_electron.sh DIR 45` makes that folder (CI's two: Electron 33
and 45).

The page tests also run in Firefox and WebKit (Safari's engine), in CI's "browsers" job; both must
pass, and the site is published only when they do:

```bash
npm install playwright-core && npx playwright-core install --with-deps firefox webkit   # in a folder of their own
CPWASM_BROWSER=firefox ELECTRON_DIR=/path/to/that/folder tools/run_tests.sh --pages     # or webkit
```

## As a website

The page runs from any static web host.  `tools/make_site.sh OUT` makes the site from a tree with every target
built: the page and its modules, the boards' demos and art, each target's firmware (with its debug-info build), the
library installer's files, the licence notices for all of it (`tools/make_notices.py`: the code each firmware
compiled in, from its build's dependency files, the libraries frozen into it and the installer's, with the full
licence texts), and a front page listing the boards.  Its paths are all relative, so it works in a
subfolder, as GitHub Pages serves a repository's site (`https://<user>.github.io/<repository>/`).  CI publishes it
there from the `wasm-port` branch (its front page linking the Releases page for the download: `--releases`) once both
test runs and both browsers pass, when the repository's Pages are set to deploy from GitHub Actions and its Actions
variable `WASM_PAGES` is `on`; `sim_tests/browser/site_page.mjs` checks the site as Pages serves it.

A static host sends no cross-origin isolation headers, so the logic analyzer times pins with the browser's coarser
clock (about 0.1 ms; `tools/serve.py` gives about 5 us locally).  The simulated network works there through the
browser (sites that allow it) or the Learning Guides' stand-ins; the local relay is for a page served from your own
computer.  No path, the relay and the MCP server included, sends a ping to the real network: the simulator answers
pings itself (`modules/network_sim/README.md`, "Raw sockets and ping").  The web workflow (CircuitPython's own, given
`settings.toml`'s network and password) runs on every board whose firmware has it (the PyPortal, the Fruit Jam, the
MagTag, the Pico 2 W, the Unicorns) on any host; a real browser reaches it through the relay's `--forward` from the
page, or `--forward` on the MCP server (`modules/network_sim/README.md`, "The web workflow").  The network modules a program
imports on the Wi-Fi boards are Python stand-ins with CircuitPython's names, values and messages, each port's where
they differ; `sim_tests/net/test_net_api.mjs` checks them, and what still differs is listed in
`modules/network_sim/README.md`, "How close to a board".

## As a download

`tools/make_release.sh OUT_DIR` makes the simulator as a zip to run on one's own computer: the site (as above, or the
one `--site` names), `serve.py` beside it (it serves the `site/` folder next to it, cross-origin isolated, on
localhost only: 8000 or the next free port), a start script for Windows, macOS and Linux (each runs `serve.py --open`,
which opens the page in the browser), and `START-HERE.txt`.  It needs Python 3; the network relay isn't in it (it's
in the source).  `sim_tests/browser/release_page.mjs` uses the zip as a downloader would: unzipped, started with
`./start-linux.sh`, every board run in the browser, cross-origin isolated, stopped with Ctrl+C.

CI makes one for each published release: Releases -> Draft a new release, a new tag starting with `v` (as
`v11.0.1-wasm-beta.1`) on `wasm-port`, "Set as a pre-release" for a beta, Publish.  The workflow's `release` job takes
the builds that commit passed with, made from that commit itself (or builds and tests it first: never an earlier
commit's builds, even with the same inputs), makes the site and the zip, checks the zip as
above, and attaches it to the release as `circuitpython-wasm-<tag>.zip`.  The tag must start with `v`:
`py/version.py` names the firmware from the latest tag that doesn't (`git describe --tags --match "[!v]*"`), so
any other tag would become the firmware's version; the job stops with that message.

## Build targets

Each target builds into the folder `board.html` and the MCP server look for:

| Target | `make` arguments | Build folder |
|--------|------------------|--------------|
| Generic board (Node CLI) | `VARIANT=standard BUILD=build-standard-sdk34` | `build-standard-sdk34` |
| Generic board (display) | `VARIANT=browser BUILD=build-browser-sdk34` | `build-browser-sdk34` |
| A board | `VARIANT=browser BOARD=<board>` (the CPX: `VARIANT=standard`) | `build-<board>-<variant>` |
| A debug build (breakpoints; needs JSPI: Node 25+, a current Chrome, Edge, Firefox or Safari) | add `DEBUGGER=1 BUILD=build-<board>-debug` | `build-<board>-debug` |

Boards: `adafruit_magtag_2.9_grayscale`, `circuitplayground_express`,
`circuitplayground_bluefruit`, `adafruit_pyportal`, `adafruit_pyportal_titano`,
`pimoroni_galactic_unicorn`, `pimoroni_cosmic_unicorn`, `pimoroni_stellar_unicorn`,
`adafruit_feather_rp2040_rfm` (also the RFM69 Feather on the page),
`raspberry_pi_pico2_w` (an RP2350A: chips/rp2350, with the CYW43439's LED,
SMPS_MODE and VBUS_SENSE as CYW0-CYW2), `raspberry_pi_pico2` (the Pico 2 W without its Wi-Fi
chip: the LED on GP25, SMPS_MODE and VBUS_SENSE on GP23 and GP24; no wifi, socketpool, ssl,
ipaddress, mdns or hmac, as its real firmware), `adafruit_fruit_jam` (an RP2350B: chips/rp2350's
package B, GPIO0-47; its 8 MB PSRAM a second pool, port/rp2_psram_heap.c; its ESP32-C6
running nina-fw 3.4.0, js/devices/esp32spi.mjs, reached by adafruit_esp32spi or by
CircuitPython's own _airlift; picogame with its DVI framebuffer target and picogame3d; its USB
host with isochronous records, usb_host_audio and usb_host_bulk, and the page's usb option: a
keyboard, typed on from the focused monitor, with a mouse (the pointer, captured by a click on
the monitor), a microphone or a bulk-streaming device, js/devices/usb_devices.mjs; its IR
receiver on the LED's pin, board.IR, with Adafruit's Mini Remote on the page; its 13 MB
CIRCUITPY, as the real board's, which holds Adafruit's Fruit Jam OS: its boot animation, launcher
and apps run, through supervisor.set_next_code_file as CircuitPython's main.c acts on it, with
the terminal in the drive's /fonts/terminal.lvfontbin).  Run
`tools/fetch_submodules.sh <target>` before a target's first build.
Changing a module setting rebuilds what depends on it by itself.

## Logic analyzer

Every board's page has a **Logic analyzer** card: up to four probes on the board's pins, their traces over time, and the bytes on its buses decoded. Clip a probe on by clicking a signal in the **Wiring** card (or pick a pin in the analyzer); recording starts with the first probe and keeps the last 10 seconds. Probing an I2C SDA, or an SPI MOSI or MISO, shows its clock (SCL, SCK) under it. **Zoom** with the buttons or the mouse wheel, **drag** to pan, **Fit** for the whole recording, **Live** to follow the newest; a **trigger** (a rising or falling edge on a channel, an I2C address, or the filter's match) stops the view at the event, in a recording still going or one a program has finished. Decoding: I2C (S, the address and R/W, A/N, data, Sr, P), SPI bytes, UART characters, NeoPixel colours.

**Filter:** pick a device the recording has seen (an I2C address, named from the bus's models such as `0x19 (LIS3DH)`, narrowed to reads or writes and a register; an SPI device by its chip select; a UART pin): its transactions stay bright, with a band behind them, and the rest of that bus dims. **<** and **>** go to the previous and next match ("3 of 17"); **List** shows the transactions (the filter's, or all) with their device, R/W, register and bytes, and a click on one shows it.

**Directives in comments:** `code.py` (and `boot.py`) can drive the analyzer from comments, so the same file runs unchanged on a board:

```python
# logic: ch1 = SDA            # a probe (a board name, GPIOn, or off)
# logic: filter = 0x77 read   # (or i2c 0x77 write reg 0xF4, spi cs D5, uart TX, none)
# logic: span = 5 ms
# logic: start
temperature = bme280.temperature   # logic: mark read the BME280
# logic: stop
```

Also `clear` and `trigger = i2c 0x77` (or `rise ch1`, `fall ch2`, `filter` for the filter's match, `none`), and the same as `#LOGIC_START`, `#LOGIC_CH1_ADD=GPIO4`, `#LOGIC_CH1_REMOVE`, `#LOGIC_MARK=...`. A directive on its own line acts at that point in the program; at the end of a line, after that line's statement. Before the program is compiled, the port hands its source to the page (`supervisor/compile.c`, `hw.source_filter`), which turns each directive into a call on the same line (`js/analyzer/directives.mjs`): line numbers and tracebacks stay right, and the file on the drive isn't changed. One that can't run where it's written (after a block's `:`, inside brackets) stays a comment, and the console says where and why. A start begins a new recording (unless one is running); a mark is a labelled line on the trace, with its line number. Directives work in `code.py` and `boot.py`, not in modules they import.

Through MCP: `analyzer` (start, stop, clear, status: which buses the program set up, the devices seen, the program's probes and marks), and `trace` (for pins by name, such as `SDA` or `LED`, or GPIO number, by default the program's probes: each one's role and notes, then a one-line-per-operation summary with the marks, the decoded spans, or the edges; `filter` as in the directive, by default the program's).

**What a trace can be trusted for** (each shown as a note under the trace when it applies):

- **Bus lines are drawn from each operation, not captured.** The simulator hands its device models whole operations (an I2C transaction, an SPI transfer, NeoPixel data, UART bytes), not wire edges; the analyzer records those and draws the lines at the bus's bit rate (`hw.i2c_bus`, `hw.spi_bus` say what the program set up). Every address, byte and ACK is exact, and when each operation started; the timing inside one is nominal, and clock stretching, glitches and rise times aren't modelled.
- **A plain pin's changes are real, timed as the simulator makes them.** Sleeps are real time, but code between two changes runs at the simulator's speed, not the chip's; in a browser the clock is coarsened (about 0.1 ms unless the page is cross-origin isolated).
- **Not captured yet:** pins driven by an rp2pio state machine, the 8-bit parallel display bus, and the IR carrier inside each mark (the marks and spaces are exact). These say "not captured" rather than show a flat line.
- **A hatched band** means more edges than the view can draw: zoom in to see each one (the recording has them all).
- **One timeline:** the program is single-threaded, so nothing it does after a bus call (a pin change, a mark, the next transaction) is placed before that call's drawn end: a chip select raised after an SPI write rises after the write, as on a board.

## Libraries

Each simulated board has built in, frozen into its firmware, exactly the libraries its real firmware does (its
port's `FROZEN_MPY_DIRS`: the MagTag and PyPortals seven, the CPX five, the Pico 2 and 2 W, Feather, Bluefruit and Unicorns
none), so a program needs in `/lib` what it would need on the board.  The fidelity gate compares them
(`tools/fidelity_gate.py`: frozen-extra, frozen-missing).  CircuitPython's own `asyncio` is a library like the others.

The page's library installer (`js/libinstall.mjs`): with "offer libraries" on (it is by default), Run looks at what
`code.py` imports that the board hasn't built in and its `/lib` hasn't, and offers those libraries from the Adafruit
bundle, with what they need, in one dialog: Install writes them into `/lib` as `.mpy` files, as `circup` installs them
on a board; Cancel runs the program as it is.  Nothing already in `/lib` is replaced.  A program that stops with
`ImportError` for a library in the bundle is offered it the same way.  Adding libraries yourself (the Drive card)
works as before.  The MCP server's `start` reports what `code.py` needs (`libraries_needed`) and installs it with
`install_libraries: true`.

The installer's files come from the bundle: `tools/make_library_index.py --bundle <unzipped py bundle>` writes
`libraries/` (each library as `.mpy`, compiled by CircuitPython's own `mpy-cross`, and `index.json` with each one's
files and requirements, from the bundle's own requirements files), served beside the page; the website and the
download carry it (`tools/make_site.sh`).  Each build writes `modules.json` beside its firmware (`tools/board_modules.py`): what the board has
built in, so the installer offers only what's missing.  Without either, the page offers nothing.

## Release and debug-info builds

Every build makes two files in its build folder, from the same link:

| File | What it is | Size (the Galactic Unicorn's) |
| --- | --- | --- |
| `circuitpython.wasm` | **The release build**: optimized, the C debug information (DWARF) and the function names stripped. What the page, MCP and every test load. | ~690 KB |
| `circuitpython.debuginfo.wasm` | **The same with the C debug information** (and function names) kept, for debugging the port's C code. | ~1,160 KB |

The linker's own output stays beside them as `circuitpython.linked.wasm`, the source of both. To debug the port's C code in a browser, open the page on the debug-info build, `board.html?board=<id>&wasm=<build folder>/circuitpython.debuginfo.wasm`; in Chrome or Edge, the "C/C++ DevTools Support (DWARF)" extension then shows the C sources, breakpoints and variables in the developer tools, and a crash's stack trace names the C functions. `?wasm=` takes only files on the page's own site: anything else is ignored, with a line on the console. Debugging Python (`?debug`, VS Code) doesn't need it: that works in the VM, on the release build of a `DEBUGGER=1` board. The Python debugger runs on MicroPython's own `sys.settrace` (a tracer written in C, `port/debugger.c`) and stops by suspending the whole WebAssembly stack, so it needs JSPI: Node.js 26 or later, or a current Chrome or Edge. Without it, the program runs as usual but can't be stopped, and the debugger says so (the DAP adapter declines to start). `WASM_OPT=none` skips optimizing: `circuitpython.wasm` is then the linker's output, debug information and all.

## Tests

`tools/run_tests.sh` runs them all, as CI does (above); `tools/run_tests.sh --list`
names each test file, and every one in `sim_tests/` must be in its list (it checks).
CI runs each runtime's list in three shares, a job each: `SHARD=2/3 tools/run_tests.sh` runs
the second, and `SHARD=2/3 tools/run_tests.sh --plan` names its tests without running them.
The shares are balanced by `tools/test_times.txt`, each test's time in CI; after tests are
added or get slower, `python3 tools/test_times.py test-results*/*.tsv > tools/test_times.txt`
remakes it from a run's results (the journals record each test's seconds).
One at a time:

```bash
sim_tests/run_all.sh build-standard-sdk34                       # the generic board
sim_tests/boards/adafruit_magtag_2.9_grayscale/run_all_panels.sh
sim_tests/run_all.sh build-<board>-browser sim_tests/boards/<board>
node sim_tests/repl/test_repl_input.mjs                         # and the other sim_tests/**/test_*.mjs
(cd mcp && npm install && node test_mcp.mjs)                    # the MCP server
```

Some Node tests use Adafruit's library bundle: set `CPWASM_BUNDLE_LIB` to
its `lib/` folder.  `sim_tests/browser/board_page.mjs` drives the page in
Chromium (Electron and Playwright), or with `CPWASM_BROWSER` in Firefox, WebKit or a
Chrome (`sim_tests/browser/browser.mjs`).

The Learning Guide survey runs Adafruit's Learning Guide programs on a simulated board and sorts what happens
(`sim_tests/survey/survey.mjs` says how):

```bash
sim_tests/survey/fetch_guides.sh ~/guides           # the guides' programs and the surveyed projects' files
GUIDES=~/guides CPWASM_BUNDLE_LIB=/path/to/bundle/lib sim_tests/survey/survey_boards.sh ~/survey titano   # or every surveyed board
```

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
JavaScript engine has JSPI (Chrome and Edge 137+, Firefox 153+, Safari 27+, Node 25+), the port
now suspends the whole WebAssembly stack there instead (`hw.suspend`, `js/jspi.mjs`), a frame at a
time, while the device models, the console and the page go on. Elsewhere (older browsers, Node 22)
it busy-waits as before. `?jspi=0` on the page turns it off (`jspi: false` for MCP's simulator in a test).

Where C code waits on a device for something only the host can supply, a host without JSPI can't supply it in time.
One such case, worked around, is an ESP32 co-processor's name lookups through CircuitPython's `_airlift` (the Fruit Jam's
ESP32-C6, the PyPortal's ESP32) when the network bridge has to ask Node or the relay: there the ESP32 answers with a
stand-in address whose connections go by name (`modules/network_sim/README.md`, "An ESP32 co-processor").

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
| `js/wasi.js` | The in-memory WASI file system (the host's side of the drive, copied in at power-on) |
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

## Real pins over USB

A program's output pins can drive a real CircuitPython board's pins too, over USB serial (Chrome or
Edge: Web Serial), with the page's **Real pins over USB** card: a simulated blink lights a real LED.
How to use it, and how to test it on a board step by step: [REAL-PINS.md](REAL-PINS.md).

## Hardware simulation

The C side is the chip: each board's own `board.c` and `pins.c` and
CircuitPython's real drivers.  Everything else on the board is a JS device
model attached to the hardware bus (`js/bus.mjs`); pin changes and bus
transactions cross synchronously (`port/hw_imports.h`).  Pin state lives in
WASM linear memory as flat slots the host reads and writes.

## Filesystem

CIRCUITPY is what it is on a board: a FAT filesystem that CircuitPython's own code formats,
mounts and guards (`supervisor/shared/filesystem.c` and `flash.c`, `lib/oofatfs`,
`extmod/vfs_fat*`, `shared-module/storage`), on the port's "internal flash", a RAM image
(`port/ram_flash.c`) as large as the real board's CIRCUITPY (`WASM_FAT_DRIVE_KB` in each board's
`mpconfigboard.h`, from its flash and CircuitPython's layout of it: 960 KB on the MagTag, 2044 KB on the
Circuit Playgrounds, 8188 KB on the PyPortals, 508 KB on the Unicorns, 3072 KB on the Pico 2, 2556 KB on the Pico 2 W, 7 MB on the
Feather RP2040 RFM, 13 MB on the Fruit Jam), so a file too large for the board doesn't fit here either.
For testing what wouldn't fit, a 32 MB drive, larger than any of these boards has (not board-like):
the page's drive-size select, MCP `launch`'s `storage: "large"`.  So a fresh drive has CircuitPython's own `code.py`, `settings.toml`
and `boot_out.txt` (and `/sd` on a board with an SD card slot), names ignore case, errors are
CircuitPython's errno numbers, the drive is read-only to code until `boot.py` remounts it (`boot.py`
itself may write it, as on a board), and `storage.getmount("/")` and `os.statvfs` give a board's
figures.  CircuitPython refuses `storage.remount` outside `boot.py` only when built with its USB
stack, which this port hasn't: it's allowed here, and a console line says a board with USB
connected would refuse it.

The host's side:
- **At power-on** the host's drive folder (the WASI root: the page's in-memory files, MCP's or a
  test's folder) is copied onto the drive (`port/fat_seed.c`); after that the host reads, lists,
  writes and removes files on the drive itself, as a computer does over USB (`cp_fat_*` exports,
  `js/fat-host.mjs`), holding CircuitPython's `filesystem_lock` as its other non-USB writers do.
- **The page** keeps each board's drive as an image in the browser's own storage (IndexedDB:
  `js/fat-store.mjs`), loaded before the board starts and saved after its writes settle; Start fresh
  removes it.  Demos run on a scratch drive (nothing is saved while one is chosen; Copy to drive puts
  one on the kept drive).  A kept drive of another size than the board's (kept before the board's
  drive was its real size, or with the 32 MB drive turned on or off) has its files copied onto a fresh
  drive of the board's size at the start (`js/fat-image.mjs` reads them), a console line naming any
  that didn't fit; a board's saves partition goes across as it was.  The Drive card saves the drive to a file on the computer (Chrome and Edge:
  kept up to date), downloads it as `CIRCUITPY-<board>.img` (a FAT disk image a computer can open),
  and loads one.
- **MCP**: `launch` takes `drive_image`, an image file that is the drive (saved when the board closes
  or power-cycles; one of another size has its files copied, as the page's), and `storage` (`board`, or
  `large` for the 32 MB drive); the `drive` tool saves it or exports the drive's files to a folder.
- **The SD card** (`port/sim_card.c`) is a FAT image too, filled from the drive folder's `/.sdcard`
  when a program opens it, mounted with CircuitPython's own `VfsFat`, and written back to that folder
  when the program ends.  On a board with a card-detect pin (the Fruit Jam's microSD slot) the card is
  in the slot or out of it (the page's microSD card, MCP's `sdcard` board option), and CircuitPython
  11 mounts it at `/sd` by itself, as `shared-module/sdcardio`'s automount does (not with
  `settings.toml`'s `CIRCUITPY_SDCARD_USB = false`, which leaves its pins to `sdioio.SDCard`, the
  RP2's SDIO rules over the same card).  Taken out, it's unmounted, what programs wrote goes back to
  the folder, and the folder stays, as the card in the hand.  The slot also answers in SD's SPI mode
  (`js/devices/sd_spi.mjs`, on the PyPortals' `SD_CS` and the Fruit Jam's SD pins), so
  `adafruit_sdcard`, the pure-Python driver, reaches the same card over `busio.SPI`.
- **The saves partition** (`CIRCUITPY_SAVES_PARTITION_SIZE`: the Fruit Jam's 2 MB) is CircuitPython's
  own: a FAT volume labelled CPSAVES after CIRCUITPY on the same flash image, mounted at `/saves`,
  writable by programs.

## Credits

- **The port** began as johnnohj's CircuitPython WebAssembly port
  (https://github.com/johnnohj/circuitpython, branch `browser-board`, commit
  `5c06c20`), imported unchanged as the series' fourth commit and credited to
  him: the frame-budgeted VM that pauses and resumes, the supervisor, the
  `common-hal` modules on memory-mapped state, the JavaScript host
  (`js/board.mjs`, the WASI filesystem, the display, and `jsffi`, since removed), the variants
  and the design notes.  His two fixes to CircuitPython's core (`terminalio`'s
  nested function, the REPL's `parse_compile_execute` calls) are the first two
  commits, and a VM hook the port uses is the third.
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
- **Code from other projects**, kept with its own headers and licences:
  - picolibc 1.8.8's maths library (`lib/picolibc-libm`), linked into the
    MagTag's build as its real firmware links it: Keith Packard and many
    others, BSD-3-Clause and other permissive licences (its `COPYING.picolibc`
    and `COPYING.NEWLIB`).
  - Four of Espressif's ESP-IDF headers (`shims/espnow/`, `shims/twai/`,
    `sim_tests/riscv/espidf/`), Apache-2.0 (`LICENSES/Apache-2.0.txt`);
    `ulp_riscv_interrupt_ops.h` is based on Claire Xenia Wolf's PicoRV32.
  - Adafruit's CircuitPython libraries copied into some demos and tests
    (`adafruit_bitmap_font`, `adafruit_display_text`, `adafruit_ticks`,
    `adafruit_touchscreen`, `adafruit_rfm9x`, `adafruit_rfm69`,
    `adafruit_irremote`, `adafruit_tlv320`, `adafruit_bus_device`,
    `adafruit_esp32spi`, `adafruit_requests`, `adafruit_connection_manager`),
    MIT: Scott Shawcroft, Tim Cocks, Kevin Matocha, Jeff Epler, Tony DiCola,
    Carter Nelson, Roy Hooper, Liz Clark, Sam Blenny, ladyada, Justin Myers
    and others.
  - picogame-libs (https://github.com/MakerClassCZ/picogame-libs:
    `picogame_game`, `picogame_ray`, in the Fruit Jam's picogame_maze demo
    with their licence), MIT: Vladimir Smitka.
  - Examples from the Adafruit Learning System, MIT: the MagTag's
    wake-on-flip and wake-on-button demos and their images (Carter Nelson for
    Adafruit), the Circuit Playground Bluefruit Morse Code Paddle (Tim Cocks
    for Adafruit, in `sim_tests/usb_audio/guide_cpb_morse/`), and the other
    guide programs the tests run, each with its header.
  - CircuitPython's and MicroPython's own code where the port adapts it
    (Damien P. George, Scott Shawcroft, microDev and others).
- **The test media** (`sim_tests/audio/tone440.mp3` and `tone660.wav`,
  `sim_tests/boards/raspberry_pi_pico2_w/assets/redblue.jpg`) are tones and a
  pattern generated for the tests.
- **Written with Claude.** The commits under the `circuitpython-wasm-port`
  name were written with the help of Anthropic's Claude, as their
  `Co-Authored-By` lines say (the model names are a best effort).  johnnohj's
  three commits are his own.
