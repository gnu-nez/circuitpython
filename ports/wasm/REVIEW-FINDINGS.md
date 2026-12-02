# Code review findings

In November 2026 the port's code was reviewed, starting with the 111 files that still held code from the port's
original import (see the README's credits), then the rest of its live code by area.  Each fault's fix came with a
test that failed before it; removals of dead code were checked by building every target and by the existing tests.

**56 findings: 6 High, 23 Medium, 27 Low.  All are fixed, removed or settled but R15, kept by decision.**

Severity: **High**, memory corruption, a crash in ordinary use, or code from elsewhere able to run in the simulator's
page; **Medium**, wrong behaviour a program can meet, a leak or a lost error; **Low**, the rest.  Commits are numbered
from CircuitPython 10.3.2 (`git rev-list --count 10.3.2..<commit>`), with their IDs.

| Finding | Severity | What was wrong | Outcome | Commits |
| --- | --- | --- | --- | --- |
| R1 | High | A trap (`RuntimeError: unreachable`) when the host called into the build between frames: a program asked for before the board's first frame started with no heap. Seen on the PyPortal Titano and the generic board in Electron 33. | Fixed | 206 (`fa8c6bcb`) |
| R2 | Low | The page's "about the real board" speed gave the VM a fixed time in each animation frame, so the board's speed followed the display's frame rate (a CPX page ran 35k to 200k loops a second); the page test's board-speed check assumed a fast host. | Fixed: the VM gets a share of real time, and frames the browser holds back for up to 250 ms are made up | 264 (`e8eeba69`), 267 (`dfd39338`) |
| R3 | Low | The page test's JSPI check failed on a 217 ms gap between frames while the page kept drawing. | Fixed in the test: it judges the page by its longest task | 240 (`86fae8eb`) |
| R4 | Medium | The JavaScript FFI (`jsffi`) could be imported by no build, and handed every build the page's globals. | Removed | 234 (`ad78f73b`) |
| R5 | Medium | A NeoPixel write was cut to its first 256 bytes before it reached the device model, so a strip longer than 85 pixels lost the rest. | Fixed | 210 (`1f5c4b90`) |
| R6 | Medium | `microcontroller.cpu.uid` set only the first of its 16 bytes. | Fixed | 211 (`88aebb5d`) |
| R7 | Medium | Random numbers were read from `/dev/random` and `/dev/urandom`, which no host provides, so `random` gave the same numbers at every power-on and `os.urandom()` raised. | Fixed: the host's random source | 215 (`e0a00271`) |
| R8 | Low | The background callbacks' reset and collection hooks were never called. | Fixed | 208 (`3e0e4bc3`) |
| R9 | Medium | A DAC output (`analogio.AnalogOut`) reached neither the devices on its pin nor the logic analyzer. | Fixed | 224 (`8ddf98f3`) |
| R10 | Low | `supervisor.status_bar.console` and `.display` started False, where a board starts with both True, and the status bar ignored them. | Fixed | 223 (`a926b470`) |
| R11 | Low | `board.exec()` with a string did nothing and said nothing (the build can't run a string). | Fixed: it says so | 232 (`2099bd2b`) |
| R12 | Medium | In the page mode a document-wide key handler typed keys into the board's console: it took Ctrl+C from the page (no copying) and swallowed Tab, Enter and the arrows. | Fixed: keys pressed on the page aren't typed into the board | 242 (`22471208`) |
| R13 | Low | Two old pages that nothing linked to, with their files. | Removed | 236 (`5ab3f8cd`), 244 (`e41fa207`) |
| R14 | Low | JavaScript files that nothing imports, needing exports no build has. | Removed | 237 (`86bcc4ba`) |
| R15 | Low | Host features that `board.mjs` imports but `board.html` never uses (hardware targets, `Fwip`, `HardwareState`'s hooks, persistence). | Kept, by decision, for later use | - |
| R16 | Low | C files that no build compiles. | Removed | 235 (`9f1db6b2`) |
| R17 | Low | Mechanisms nothing uses (an event ring drained every frame that nothing writes, among others). On the way: every board build carried the generic board's framebuffer, so MCP's display tool returned a black picture on boards with no screen. | Removed; the framebuffer fixed | 247 (`4fa18553`), 248 (`0dfe3548`) |
| R18 | Low | Configuration that nothing reads (unused settings and flags, a stale include path, a FAT setting that contradicted the Makefile) and comments describing what wasn't so. | Removed (every build byte for byte the same) | 249 (`c9db98ff`) |
| R19 | Low | Copies of CircuitPython's own files (`linker.h`, `port_heap.h`, `display.c`, `background_callback.c`) that shadowed or duplicated the originals. | Replaced by CircuitPython's own | 250 (`99d20def`), 256 (`d0a6b95f`) |
| R20 | High | The page loaded a firmware from any URL in `?wasm=`, so a crafted link could run another site's build in the simulator's origin. | Fixed: only the page's own site's builds load (with R4) | 209 (`c90f65a7`) |
| R21 | High | A garbage collection marked only what the VM's roots reach, so it could free objects that only a display or an alarm referred to. | Fixed | 207 (`8d62b10b`) |
| R22 | Medium | The debugger's exports, which the host calls between frames, allocated with no heap before the first frame or on a bad argument (R1's fault). | Fixed | 222 (`03d64372`) |
| R23 | Medium | Inside a long computation called from C (`sorted()` with a key, `str.join` over a generator, a large `tuple()`), the heap can't be collected and reaches the build's limit. | Settled: the console says so when it happens, and the `SPILL_POINTERS=1` build collects anywhere; a general fix was tried and withdrawn (it broke three of five test programs) | 254 (`8cd235bd`), 257 (`d1649fb7`) |
| R24 | Medium | At every VM restart (a run, a reload, a reset, a wake) the old heap was never ended: its finalisers didn't run, so files left open lost their data, and its growth wasn't given back. | Fixed | 219 (`19776d7b`) |
| R25 | Low | The IR remote's model sent one repeat code per timer tick, so a late tick lost a repeat. | Fixed: one repeat for every 108 ms of a hold, by its own clock | 265 (`f57d46c4`) |
| R26 | Medium | A REPL statement's frame was never taken off the Python stack, so the REPL broke after about 250 statements in a session. | Fixed | 212 (`7e9b4909`) |
| R27 | High | A REPL statement paused in a sleep or an `input()` survived a soft reboot, a reset or a new run, and was resumed later on a heap that no longer held it. | Fixed | 213 (`f62b1df1`) |
| R28 | Medium | Ctrl-C and Reset did nothing during a paused `time.sleep()` or `input()` until it ended. | Fixed | 214 (`68b46c06`) |
| R29 | Medium | `UART.read(n)` with fewer than n bytes waiting returned `None` and dropped them; the timeout was stored and never used. | Fixed: the bytes there are returned, and the timeout waits where the host can suspend (JSPI) | 216 (`f9c82837`), 246 (`d142f26d`) |
| R30 | Medium | UARTs, `board.I2C()`'s lock and PWM outputs outlived the run that made them; only the pins were reset. | Fixed | 217 (`6d51b1ad`) |
| R31 | Medium | The generic board's `board` module could be written, and `board.FOO = 1` hung the board. | Fixed | 218 (`c9102b3e`) |
| R32 | Low | `microcontroller.cpu.reset_reason` stayed `POWER_ON` after `microcontroller.reset()` and after the Reset button. | Fixed: `SOFTWARE` and `RESET_PIN` | 220 (`6268661d`) |
| R33 | High | A delay inside a background task, such as an e-paper display finishing a refresh, raised an exception nothing could catch; Stop or Reset then ended the build in `abort()`. | Fixed | 221 (`92829f3a`) |
| R34 | Low | A page-test check on sleeps inside a generator rounded their total, so 50 ms of delay anywhere failed it. | Fixed in the test: each sleep timed on its own | 266 (`734ee844`) |
| R35 | Low | The frame's landing point took any exception that reached it for a pause, so an error that nothing handled didn't stop the board (no ordinary way to reach it was known). | Fixed | 269 (`2baba5f0`) |
| R36 | Medium | The generic board's canvas showed only the top-left 300x150 of its 480x360 display. | Fixed | 226 (`649be73c`) |
| R37 | Medium | `delay_us()` returned at once in the browser: the browser's WASI `poll_oneoff` didn't wait. | Fixed | 227 (`99e1c7da`) |
| R38 | Medium | Typed input wasn't sent as UTF-8, so non-ASCII characters broke `input()`. | Fixed | 228 (`13f205ea`) |
| R39 | Low | After Reset, with the drive from the browser's storage, "Code done running." was missing. | Fixed | 229 (`8cb3a958`) |
| R40 | High | A frame that threw (a trap in the build) left the board dead with nothing said. | Fixed: the board stops and the console says so; Reset reloads the page | 230 (`83690be2`) |
| R41 | Low | A firmware file that wasn't there gave a misleading compile error. | Fixed: it says the file is missing | 231 (`79d32955`) |
| R42 | Medium | The host's drive calls failed before the board's first frame, so the page's editor could come up empty on a stored drive, and Save + Run then overwrote the stored program. | Fixed | 225 (`519434a3`) |
| R43 | Medium | After `code.py` ended, the REPL reused its VM, so the program's variables stayed visible and displays kept their last picture; a board starts a fresh VM and returns its screen to the terminal. | Fixed | 251 (`291abbf7`), 253 (`39a7daba`) |
| R44 | Low | Switching an output to an input told the devices nothing, and an input with no pull read the level the pin last drove. | Fixed | 270 (`09b83ff7`) |
| R45 | Low | `busio` and `pwmio` accepted what real ports refuse: a pin used twice, 0 Hz, and similar. | Fixed | 272 (`0620c379`) |
| R46 | Low | Setting `uart.baudrate` never reached the host, so the logic analyzer and the devices kept the old rate. | Fixed | 273 (`b7128b06`) |
| R47 | Low | The pins' claimed and never-reset state was written into objects defined `const`. | Fixed: kept by pin number | 276 (`913471ff`) |
| R48 | Low | A line longer than the serial input ring (4,087 bytes) lost its end, its Enter with it. | Fixed: the host keeps the rest, so `input()` gets the line whole | 278 (`5549a72e`) |
| R49 | Low | The browser's WASI file system accepted what WASI refuses. | Fixed: it refuses, with WASI's errors | 279 (`3436d07f`) |
| R50 | Low | In the page mode a hidden tab gets no frames while the board's clock runs on. | Fixed: a board on a hidden page runs on from a timer, as a real board does | 280 (`fe0312f7`) |
| R51 | Medium | `supervisor.reload()` could run the statement after it when the frame's time ran out at the check right after the call. | Fixed | 239 (`8b0dce02`) |
| R52 | Low | The browser test stopped its MCP server with the page still attached (a race at teardown). | Fixed in the test | 241 (`441df0c3`) |
| R53 | Medium | A delay with no program running left a pause for the next program to trip on. | Fixed | 252 (`a18c0cfd`) |
| R54 | Low | The debugger test, under Node 26, sometimes never ended after its last check. | Fixed in the test | 258 (`98fa30cc`) |
| R55 | Medium | The C stack check measured from wherever the VM had started, so printing a program's `KeyboardInterrupt` could stop the board. | Fixed | 274 (`1b6c1700`) |
| R56 | Medium | In the worker mode, a snapshot that failed froze the page's view of the board. | Fixed | 275 (`9fd0cf89`) |
