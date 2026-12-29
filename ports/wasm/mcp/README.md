# MCP server for the CircuitPython WASM simulator

`server.mjs` is an [MCP](https://modelcontextprotocol.io) server that runs a simulated board in Node.js (no browser) and gives an AI assistant the controls a person has on `board.html`:
- the drive's files;
- running code, the console and the REPL;
- the buttons;
- the board's pose (orientation and movement), which drives the accelerometer;
- the sensors;
- the display as an image;
- every pin's live level.

It's a separate program. It does nothing unless an MCP client starts it, and it doesn't change the firmware or the page.

It serves MCP clients of both protocol eras, the 2026-07-28 revision and the 2025 ones before it (the MCP TypeScript SDK v2's `serveStdio`, and its HTTP handler for `--http`), so an MCP client of either era can use it. Where it asks the user something (`--network=ask`), it answers the call with the question (2026-07-28's `input_required`), which the SDK turns into a request to the client for one of the 2025 era.

## Setup

1. Build the MagTag (from `ports/wasm`): `make VARIANT=browser BOARD=adafruit_magtag_2.9_grayscale WASI_SDK=... WASM_OPT=...`. For the generic board, build `VARIANT=browser` as well (the page's build, with its 480x360 display; without it the generic board runs the `VARIANT=standard` build the tests use, which has no display).
2. Install the server's dependencies, the MCP TypeScript SDK v2 (its server, client and Node.js HTTP packages) and zod 4 (Node.js 22 or later):

   ```
   cd ports/wasm/mcp
   npm install
   ```

3. Add it to your client. Use absolute paths.
   - **Claude Code:** `claude mcp add circuitpython-wasm -- node /path/to/ports/wasm/mcp/server.mjs`
   - **Claude Desktop** (`claude_desktop_config.json`):

     ```json
     { "mcpServers": { "circuitpython-wasm": { "command": "node", "args": ["/path/to/ports/wasm/mcp/server.mjs"] } } }
     ```

The server finds builds in `ports/wasm` (`build-adafruit_magtag_2.9_grayscale-browser/`, `build-standard/`). Set `CPWASM_BUILD_DIR` to look elsewhere, or pass `wasm` to `launch`.

To check it end to end (the dishwasher guide's wake-on-flip driven only through MCP, plus every tool): `npm test`.

## Driving a board on a browser page (attach_page)

`attach_page name=tab board=adafruit_magtag_2.9_grayscale` returns an address to open in a browser (`board.html?...&mcp=PORT&mcptoken=TOKEN`). The page connects back to this server and shows a "Controlled from MCP" card (with Disconnect); then `target=tab` drives that page's board, so the person watches it happen: `state`, `console`, `run_file` (for `/code.py`, the page's own Run, and `write_file` of `code.py` puts it in the editor), `exec`, `send_line`, `stop`, `list_files`, `read_file`, `write_file`, `button`, `display` (the page's screen as a PNG) and `wait`. The other tools say they aren't available for a page.

The server listens for pages on 127.0.0.1 only (`CPWASM_MCP_PAGE_PORT` picks the port; any free one otherwise), and each address carries a random token, so only a page opened with it can connect. `base_url` is where `board.html` is served (default `http://127.0.0.1:8125/board.html`).

## The drive, as on a board

`launch` with `shared_drive: true` turns this off for that board (code and the computer both may write the drive at any time, and `remount` works anywhere): handy for programs that save files without a `boot.py`, but **not like a board**, where such a program fails with `OSError: [Errno 30]`. The page has the same switch in its Drive card.

CIRCUITPY behaves as on a board with USB: at each boot the computer (MCP, the page) may write it and the board's code may not (writes raise `OSError: [Errno 30] Read-only filesystem`, `storage.getmount("/").readonly` is True). A `boot.py` that calls `storage.remount("/", readonly=False)` gives it to the code; then `write_file` and `remove_file` are refused until a power cycle whose `boot.py` leaves it to the computer (`power_cycle` with `hold` for a boot.py that checks a button). `remount` outside `boot.py` raises CircuitPython's "Cannot remount path when visible via USB." `exec` works either way (it stands in for typing at the REPL).

## Inputs, then what the screen shows

`button`, `touch`, `switch` and `encoder` wait `settle_ms` (default 100) after the action before they return, so the program has reacted and redrawn when a `display` or `pixels` call follows. `settle_ms: 0` returns at once.

## Typing into the serial console

`send_line line=...` types a line and Enter: a running program's `input()` waits for it (as on a board), and with nothing running it goes to the REPL. At the REPL, statements run as `code.py` does: `time.sleep()` pauses, `input()` waits, and `stop` (Ctrl-C) interrupts a long one.

## Power, and deep sleep

`launch power=usb` (the default) is a board on a USB cable: CircuitPython only pretends to deep sleep ("Pretending to deep sleep until alarm, CTRL-C or file write.", then "Woken up by alarm."), and the reset reason stays what it was. `power=battery` is a board on battery: it really sleeps, says nothing, and `microcontroller.cpu.reset_reason` is `DEEP_SLEEP_ALARM` when it wakes. Either way `alarm.wake_alarm` says what woke it, and `state` says what a sleeping board waits for. On the MagTag, `alarm.touch.TouchAlarm(pin=board.D10)` wakes it when its D10 pad is touched (`touch name=D10`), and `preserve_dios` keeps outputs on through the sleep.

## Over HTTP

`node mcp/server.mjs --http=PORT` (or `CPWASM_MCP_HTTP=PORT`) serves MCP's Streamable HTTP on `http://127.0.0.1:PORT/mcp`, for a client that connects to a running server instead of starting one. It listens on 127.0.0.1 only. Its handler keeps no sessions (the MCP TypeScript SDK v2's, for both protocol eras): every client that connects shares the same running boards.

## The network (off unless you allow it)

The server starts with the network forbidden. You allow it, and set its limits, when you add the server to your client:

```
claude mcp add circuitpython-wasm -- node /path/to/ports/wasm/mcp/server.mjs --network=allow --allow=api.example.com,*.adafruit.io --deny=ads.example.com
```

(or `CPWASM_NETWORK=allow`, `CPWASM_NETWORK_ALLOW`, `CPWASM_NETWORK_DENY`).
- The assistant can then launch a board with `network: "online"`; without your setting that fails and says how to allow it.
- `--network=ask` instead asks you each time (your MCP client shows the question), if your client supports MCP elicitation. Otherwise online launches are refused, with a note to use `--network=allow`.
- The assistant can't change the lists.
- Private and loopback addresses are blocked unless you list them.
- No ping reaches the real network: the server carries DNS, TCP, TLS and UDP, and the simulator itself answers a ping or an ICMP echo, 20 ms from any address (`modules/network_sim/README.md`, "Raw sockets and ping").
- Everything is logged: `[net] ...` lines in the console, and the `network` tool.
- `--forward=PORT` (or `CPWASM_FORWARD`; `PORT:BOARDPORT` for a port other than 80) opens a port on your computer, 127.0.0.1 only, for each online board: `http://127.0.0.1:PORT/` reaches the board's port 80, so you can open the web workflow of a board whose firmware has it (the PyPortal, the Fruit Jam, the MagTag, the Pico 2 W, the Unicorns; given `CIRCUITPY_WIFI_SSID`, `CIRCUITPY_WIFI_PASSWORD` and `CIRCUITPY_WEB_API_PASSWORD` in its `settings.toml`) in your own browser, or a program's own server. The first online board gets `PORT`, others the next free one; `launch` and the `network` tool say where. Off unless you set it.

## Tools

| Tool | What it does |
|---|---|
| `boards` | The boards it can run, whether each is built, and each board's demos |
| `launch` | `network`: `offline` (default) or `online` (only if you allowed it). Power on a board with a drive folder (or a new temporary one), optionally writing `code`, or copying one of the board's demos (`demo`), then run `code.py`. The libraries the board's programs need (the Unicorns' `galactic_unicorn`) go in `lib/` unless the drive has them (`libs: false` skips this). MagTag: `panel` is `ssd1680` (2025 edition, default) or `il0373` (original). `clock` is `board` (starts at 2000-01-01, as on a board whose time isn't set) or `host` (this computer's local time). |
| `state` | Running, deep sleep (and what it waits for), REPL or idle; devices; pose |
| `console` | Console output since the last read; can wait for more, or for a pattern |
| `wait` | Wait for deep sleep, idle, N display refreshes, or a console pattern |
| `run_file` | Run a file from the drive as the program (default `/code.py`) |
| `exec` | Run a Python snippet and return its output (the board must be stopped first) |
| `repl` | Type a line at the REPL and return its output |
| `stop` | Ctrl-C: interrupt the program, or cancel a deep sleep |
| `power_cycle` | Off and on: a fresh chip, sleep memory lost, the e-paper keeps its image. `hold` (e.g. `["A"]`): buttons held while it starts, for a `boot.py` that looks at one. Says whether the board's code has the drive (`code_has_drive`). |
| `set_hardware_key` | The MagTag's eFuse key blocks (`board.EFUSE_KEY0` to `EFUSE_KEY5`, `hardwarekey`), blank on a new chip: burns a 32-byte key into one, as `espefuse.py burn_key` does, with purpose `hmac` (HMAC_UP, for `hmac.new()`) or `ds` (a Digital Signature key, for `cryptography`'s `load_digital_signature_key()` with ds_params from Espressif's `configure_ds.py`); read-protected unless `read_protect` is false. A block can be burned once, and is kept across power cycles. The board power-cycles after, as after burning a real one. With no key, lists the blocks. |
| `list_files`, `read_file`, `write_file`, `remove_file` | The drive's files (text or base64), from the computer's side. `write_file` with `restart` reruns `code.py`, as saving does on a board. Paths outside the drive are refused. As on a board, `write_file` and `remove_file` are refused while the board's code has the drive (its `boot.py` called `storage.remount("/", readonly=False)`). |
| `button` | `tap` (a short press, default 100 ms), `hold` (down for `ms`, default 1000, then up; returns after the release), or `press` / `release` (return at once, for chords or holds around other calls). MagTag: A–D. |
| `pose` | Set a named orientation, rotate about the world axes (pitch x, yaw y, roll z), `move_to` a position (it stays there), `shake`, or `reset`. Returns the angles and the accelerometer reading. |
| `sensor` | `light` (0–1; MagTag, CPX), `battery` (volts; MagTag), `temperature` (°C; CPX), `sound` (0–1, the microphone's loudness; CPX) |
| `touch` | Touch or let go of a capacitive pad (CPX: A1–A7), optionally for `ms`. A pad calibrates when the program first uses it, as on a board, so touch it after that. |
| `switch` | Set the slide switch (CPX: `left` reads True) |
| `display` | The display as a PNG (MagTag e-paper, exact grays or the e-paper look) |
| `pixels` | A screen as numbers: `rows[y][x] = [r, g, b, l]`, r, g, b the colour as shown (the PNG's values), l the relative luminance of the light (0-255, linear: 128 is half the light of full white; for an LED matrix, what the LEDs give off). A region (`x`, `y`, `w`, `h`) for big screens; `which: "neopixels"` for the NeoPixels as lit. |
| `volume` | What the speaker plays and how loud: each sound's level (peak and RMS, % of full scale, and dBFS: the program's own volume) and what's heard at the speaker volume. `set` (0-100) sets the speaker volume, as the page's volume control. |
| `drive` | `save_image` writes CIRCUITPY as an image file (path, or launch's `drive_image`); `export` copies every file on the drive into a folder. `launch` takes `drive_image`: an image file that is the drive (loaded if it exists, the drive folder then not copied in; made otherwise; saved when the board closes or power-cycles). `read_file`, `list_files`, `write_file` and `remove_file` go through the drive itself, so they see what the board's code wrote. |
| `analyzer` | The logic analyzer: `start` records every pin change, I2C/SPI transaction, NeoPixel write, PWM setting, UART byte and analog level (the last 10 s); `stop`, `clear`; `status` lists the buses the program set up, with their pins and speeds. |
| `trace` | What it recorded, for pins by name (`SDA`, `LED`, `BUTTON_A`) or GPIO number (by default the program's `# logic: chN` probes): each one's role and what its trace can be trusted for, then `summary` (one line per operation, with the program's marks), `decode` (the decoded spans: I2C S, address, A/N, data, Sr, P; SPI bytes; UART characters; NeoPixel colours) or `edges` (level changes). `filter`: one device (`0x19`, `i2c 0x19 read reg 0x28`, `spi cs <pin>`, `uart <pin>`, `none`; by default the program's `# logic: filter`). Bus lines are drawn from each operation: exact bytes, nominal timing inside one. A program's `# logic:` directives (start, stop, mark, probes, filter) act here too; status lists the devices seen, the probes and the marks. |
| `pins` | Every pin with its GPIO, the part it connects to, and its live level or voltage; bus activity |
| `attach` | Wire a part to the board's pads, as a guide does (CPX: `rotary_encoder` on two pads) |
| `encoder` | Turn an attached rotary encoder by whole detents |
| `crickit` | The attached Crickit's inputs: ground or release a signal pin, touch a pad; `state` shows its servos, motors, drives and NeoPixels |
| `ir` | Send an IR code to the receiver: a Mini Remote button (`Vol+`, `1`...) or four NEC bytes; `state` shows what the board's IR LED sent |
| `network` | Whether the server may go online (your setting), whether the board is online, the allow/deny lists, and the network log |

## More than one board

`launch` takes a `name` (default `board`); launching a name again replaces that board, and other names run alongside it. The last board launched (or chosen with `select`) is the one the tools act on; every other tool takes `target=<name>` to act on another. `running` lists them, `close` powers one off.

Boards in one server share the air: Bluetooth LE (`_bleio`) and the LoRa and RFM69 radios hear each other, and `link_ir` points a board's IR at the other linked boards. `radio` shows a board's LoRa or RFM69 radio and sets the shared air's signal strength and packet loss. For example, two Feather RP2040 RFM95s named `tx` and `rx`: `tx` sends with `adafruit_rfm9x`, and `console target=rx` shows the packet.

## Feature parity with the page

When a feature is added to the page or the simulated hardware, update this table and, where it makes sense, the server. A feature that's presentation only can stay out, but say so here.

| Feature on `board.html` | MCP |
|---|---|
| Board picker (type to filter), `?board=` | `boards` (the same registry, `js/boards/index.mjs`), `launch` (`board`) |
| Demos, Run `code.py` | `launch` (`demo`, `code`), `run_file` |
| MagTag 2025 / original selector | `launch` (`panel`) |
| (no page control yet) the board's clock | `launch` (`clock`) |
| The `code.py` editor | `read_file`, `write_file` (with `restart`) |
| Stop, Reset | `stop`, `power_cycle` |
| Serial console | `console`, `wait` (console pattern) |
| The serial input line (a program's `input()`, the REPL) | `send_line`, `repl` |
| Buttons A–D (click, hold, keys) | `button` (`tap`, `hold`, `press`, `release`) |
| Flip, turn, lay flat | `pose` (`orientation`) |
| 3D control: Rotate (pitch, yaw, roll) | `pose` (`rotate`) |
| 3D control: Move (X, Y, Z) | `pose` (`move_to`). The move itself is the jolt; there's no spring back in MCP, since a second `move_to` puts the board back. |
| 3D control: Shake, Reset | `pose` (`shake`, `reset`) |
| Light, battery, temperature and sound sliders | `sensor` |
| CPX touch pads, slide switch | `touch`, `switch` |
| CPX Parts card: a rotary encoder and its dial | `attach`, `encoder` |
| CPX IR remote (and what the board sent) | `ir`, `state` (`ir_sent`) |
| CPX Crickit panel (auto-attached, or "Attach a Crickit") | `attach` (`crickit`), `crickit`, `state` (`crickit`) |
| CPX "use my microphone" | Not in MCP: it's the user's own microphone (`sensor sound` sets the level instead) |
| The e-paper panel (exact / e-paper look) | `display` (`palette`) |
| The generic board's screen (its 480x360 framebuffer) | `display` |
| Board view with pins; wiring view | `pins` |
| NeoPixels, LED, status line | `state` (devices, deep sleep) |
| "Turn with the board", "show pins" | Not in MCP: how the page draws things |
| The Network card (off by default; allow/deny lists; the log) | `launch` (`network`; the lists are the user's, set when starting the server), `network` (status and log) |

## Notes

- **`exec` runs its snippet as a file on the drive** (`.mcp-exec.py`, removed afterwards). The port's `cp_exec()` doesn't run source strings yet.
- **Real time.** The board runs in real time: about one frame per millisecond.

## Credit

The idea of an MCP server for a CircuitPython simulator comes from cp-desktop-lab's `cp_mcp.py` (https://github.com/MakerClassCZ/cp-desktop-lab, Vladimir Smitka, MIT). This server is written separately, for this simulator; no code is copied.
