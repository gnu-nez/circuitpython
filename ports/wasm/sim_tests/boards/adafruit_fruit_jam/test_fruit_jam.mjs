// The simulated Fruit Jam (CircuitPython 11.0.1's adafruit_fruit_jam): its RP2350B pins and names; the DVI display
// CircuitPython starts at boot (picodvi_autoconstruct) as the monitor's EDID decides (720x400 on a 1080p monitor,
// 640x480 on a 4:3 one, none without one unless settings.toml says "always"), with the board's own DVI audio
// (supervisor.runtime.audio) at 640 pixels wide; the PSRAM heap and internal RAM (the DVI framebuffer in internal RAM,
// as DMA needs); the pins board.c keeps driven (PERIPH_RESET, the USB host's 5 V); the USB host port it starts; the
// red LED (lit low), the five NeoPixels and the three buttons; the IR receiver on the LED's pin (board.IR); CIRCUITPY's
// size as the real board's (13 MB); the terminal in the drive's own font (/fonts/terminal.lvfontbin, as Fruit Jam OS
// ships one), program after program.
//   node sim_tests/boards/adafruit_fruit_jam/test_fruit_jam.mjs     (from ports/wasm, after building the Fruit Jam)
import path from 'node:path';
import { mkdirSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../../tmpdir.mjs';
import { Simulator } from '../../../mcp/simulator.mjs';
import { miniRemoteBytes } from '../../../js/devices/ir.mjs';

let failed = 0;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok || !detail ? '' : `\n     ${detail}`}`); if (!ok) failed++; };

async function board(monitor, settings = null) {
    const drive = await tempDir('fruit-jam-');
    const sim = new Simulator({ board: 'adafruit_fruit_jam', drive, boardOptions: { monitor } });
    await sim.start();
    if (settings !== null) {
        await sim.writeDriveFile('settings.toml', settings);
        await sim.powerCycle();
    }
    return sim;
}

async function run(sim, lines, { during = null } = {}) {
    await sim.writeDriveFile('t.py', lines.join('\n'));
    sim.readConsole();
    sim.runFile('/t.py');
    if (during) await during(sim);
    await sim.waitFor({ timeoutMs: 30000, minMs: 50, until: () => sim.state().phase !== 'code' });
    return sim.readConsole();
}

const DISPLAY_INFO = [
    'import board, supervisor',
    'd = board.DISPLAY',
    'print("display", bool(d), d.width if d else 0, d.height if d else 0, supervisor.runtime.display is d if d else supervisor.runtime.display)',
    'a = supervisor.runtime.audio',
    'print("audio", type(a).__name__)',
];

// A 1080p monitor: 720x400, no board audio (DVI audio rides only in a 640-wide mode).
let sim = await board('hd');
let out = await run(sim, [
    ...DISPLAY_INFO,
    'import os, sys, microcontroller',
    'print("names", os.uname().machine, sys.platform, board.board_id)',
    'print("gpios", len([p for p in dir(microcontroller.pin) if p.startswith("GPIO")]), board.A0 is microcontroller.pin.GPIO40, board.NEOPIXEL is microcontroller.pin.GPIO32)',
    'print("sdio", [str(p) for p in board.SDIO_DATA])',
]);
check(/display True 720 400 True/.test(out) && /audio NoneType/.test(out), 'a 1080p monitor: board.DISPLAY at 720x400, supervisor.runtime.display, no board audio', out);
check(/names Adafruit Fruit Jam with rp2350b RP2350 adafruit_fruit_jam/.test(out), 'the board names itself as the real one does', out);
check(/gpios 48 True True/.test(out) && /sdio \['board.SD_MISO', 'board.SDIO_DATA1', 'board.SDIO_DATA2', 'board.SD_CS'\]/.test(out),
    'the RP2350B\'s 48 GPIOs, A0 on GPIO40, the NeoPixels on GPIO32, the SDIO data pins', out);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
await pause(300);                                   // (the monitor takes a copy about 15 times a second)
const m = sim.devices.dvi.mode;
check(m && m.width === 720 && m.height === 400 && m.outWidth === 720, 'the monitor shows the 720x400 mode', JSON.stringify(m));
let lit = 0;
for (let i = 0; i < sim.devices.dvi.frame.length; i++) if (sim.devices.dvi.frame[i]) lit++;
check(lit > 100, 'the terminal is drawn on the DVI framebuffer', `${lit} non-black bytes`);

// The PSRAM heap, and internal RAM with the 720x400 framebuffer (288000 bytes) in it.
out = await run(sim, [
    'import microcontroller, gc',
    'b = bytearray(6 * 1024 * 1024)',
    'print("6 MB", len(b))',
    'del b',
    'for n in (40000, 120000):',
    '    try:',
    '        with microcontroller.internal_memory:',
    '            c = bytearray(n)',
    '        print("inside", n, "ok")',
    '    except MemoryError:',
    '        print("inside", n, "MemoryError")',
    '    c = None',
]);
check(/6 MB 6291456/.test(out), 'a 6 MB bytearray fits (the 8 MB PSRAM)', out);
check(/inside 40000 ok/.test(out) && /inside 120000 MemoryError/.test(out), 'internal RAM holds the DVI framebuffer: 40000 bytes inside internal_memory, not 120000', out);

// PERIPH_RESET (the DAC's and the ESP32-C6's reset) and the USB host's 5 V: board.c keeps them high, even after a
// program drives them low and ends.
out = await run(sim, [
    'import board, digitalio',
    'r = digitalio.DigitalInOut(board.PERIPH_RESET)',
    'r.switch_to_output(False)',
    'p = digitalio.DigitalInOut(board.USB_HOST_5V_POWER)',
    'p.switch_to_output(False)',
    'print("low")',
]);
check(/low/.test(out) && sim.bus.readPin(22) === 1 && sim.bus.readPin(11) === 1, 'PERIPH_RESET and USB_HOST_5V_POWER back high after the program', `22=${sim.bus.readPin(22)} 11=${sim.bus.readPin(11)}`);

// The USB host port board.c started: the same pins give it back; they're in use.
out = await run(sim, [
    'import board, usb_host, digitalio',
    'p = usb_host.Port(board.USB_HOST_DATA_PLUS, board.USB_HOST_DATA_MINUS)',
    'print("port", type(p).__name__)',
    'try:',
    '    digitalio.DigitalInOut(board.USB_HOST_DATA_PLUS)',
    'except ValueError as e:',
    '    print("dp:", e)',
]);
check(/port Port/.test(out) && /dp: USB_HOST_DATA_PLUS in use/.test(out), 'the USB host port is started at boot and keeps its pins', out);

// The red LED (lit while low), the NeoPixels, the buttons (looked at while the program runs: when it ends, the first
// NeoPixel is CircuitPython's status LED).
let seen = null;
out = await run(sim, [
    'import board, digitalio, neopixel_write, keypad, time',
    'led = digitalio.DigitalInOut(board.LED)',
    'led.switch_to_output(False)',
    'pin = digitalio.DigitalInOut(board.NEOPIXEL)',
    'pin.switch_to_output()',
    'neopixel_write.neopixel_write(pin, bytes((10, 20, 30)) * 5)',
    'keys = keypad.Keys((board.BUTTON1, board.BUTTON2, board.BUTTON3), value_when_pressed=False, pull=True)',
    'print("ready")',
    't = time.monotonic()',
    'while time.monotonic() - t < 1.5:',
    '    e = keys.events.get()',
    '    if e and e.pressed:',
    '        print("pressed", e.key_number)',
    '    time.sleep(0.01)',
], { during: async (s) => {
    await s.waitFor({ timeoutMs: 10000, pattern: /ready/ });
    await pause(300);
    seen = { led: s.devices.led.on, colors: s.devices.pixels.colors.map((c) => [...c]) };
    s.devices.buttons.BUTTON2.press();
    await pause(200);
    s.devices.buttons.BUTTON2.release();
} });
check(seen && seen.led === true, 'the red LED is lit while its pin is low', JSON.stringify(seen));
check(seen && seen.colors.every((c) => c[0] === 20 && c[1] === 10 && c[2] === 30), 'the five NeoPixels show what was written (GRB)', JSON.stringify(seen));
check(/pressed 1/.test(out), 'BUTTON2 pressed gives keypad event 1', out);
await sim.stop?.();

// A 4:3 monitor: 640x480, and the board's own DVI audio, supervisor.runtime.audio, which plays.
sim = await board('vga');
out = await run(sim, [
    ...DISPLAY_INFO,
    'import audiocore, array, math, time',
    's = array.array("h", [int(math.sin(i / 8 * math.pi) * 10000) for i in range(16)])',
    'a.play(audiocore.RawSample(s, sample_rate=48000), loop=True)',
    'time.sleep(0.2)',
    'print("playing", a.playing)',
    'a.stop()',
]);
check(/display True 640 480 True/.test(out) && /audio AudioOut/.test(out) && /playing True/.test(out),
    'a 4:3 monitor: board.DISPLAY at 640x480, and supervisor.runtime.audio plays', out);
out = await run(sim, DISPLAY_INFO);
check(/audio AudioOut/.test(out), 'supervisor.runtime.audio outlives the program', out);
await sim.stop?.();

// No monitor: no display; settings.toml's CIRCUITPY_PICODVI_ENABLE = "always" starts one anyway, at the size asked.
sim = await board('none');
out = await run(sim, DISPLAY_INFO);
check(/display False 0 0 None/.test(out) && /audio NoneType/.test(out), 'no monitor: no board.DISPLAY, no display, no audio', out);
await sim.writeDriveFile('settings.toml', 'CIRCUITPY_PICODVI_ENABLE = "always"\nCIRCUITPY_DISPLAY_WIDTH = 320\n');
await sim.powerCycle();
out = await run(sim, DISPLAY_INFO);
check(/display True 320 240 True/.test(out), 'no monitor, CIRCUITPY_PICODVI_ENABLE = "always" and CIRCUITPY_DISPLAY_WIDTH = 320: 320x240', out);
await sim.stop?.();

// The IR receiver on board.IR (GPIO29, the red LED's pin): a press of the Mini Remote's Play/Pause as pulseio.PulseIn
// reads it, an NEC frame (a 9 ms mark, 4.5 ms space, 32 bits, a final mark).
sim = await board('hd');
out = await run(sim, [
    'import board, pulseio, time',
    'print("same pin", board.IR is board.LED)',
    'p = pulseio.PulseIn(board.IR, maxlen=120, idle_state=True)',
    'print("ready")',
    't = time.monotonic()',
    'while len(p) < 67 and time.monotonic() - t < 3:',
    '    time.sleep(0.05)',
    'pulses = [p[i] for i in range(len(p))]',
    'print("pulses", len(pulses), pulses[:2])',
    'bits = [1 if pulses[i] > 1100 else 0 for i in range(3, 66, 2)]',
    'print("bytes", [int("".join(str(b) for b in bits[k * 8:k * 8 + 8]), 2) for k in range(4)])',
], { during: async (s) => { await s.waitFor({ timeoutMs: 5000, pattern: /ready/ }); s.devices.irReceiver.sendNec(miniRemoteBytes('Play/Pause')); } });
check(/same pin True/.test(out) && /pulses 67 \[9000, 4500\]/.test(out) && new RegExp(`bytes \\[${miniRemoteBytes('Play/Pause').join(', ')}\\]`).test(out),
    `the IR receiver on board.IR (the LED's pin): the Mini Remote's Play/Pause read by pulseio.PulseIn as an NEC frame (${miniRemoteBytes('Play/Pause')})`, out);
await sim.stop?.();

// CIRCUITPY as large as the real board's: its 16 MB flash less the firmware, the NVM and the 2 MB saves partition (13 MB).
// And the terminal in the drive's own font: CircuitPython 10's /fonts/terminal.lvfontbin (here the unifont that
// CircuitPython's own lvfontio test uses, ports/zephyr-cp/tests/lvfontio), its glyphs read from the open file as
// text arrives, program after program (each VM start used to mount the drive afresh, which left the open file
// unreadable: a blank terminal).
{
    const drive = await tempDir('fruit-jam-font-');
    mkdirSync(path.join(drive, 'fonts'));
    copyFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'zephyr-cp', 'tests', 'lvfontio', 'unifont-16.0.02-ja.bin'),
        path.join(drive, 'fonts', 'terminal.lvfontbin'));
    sim = new Simulator({ board: 'adafruit_fruit_jam', drive });
    await sim.start();
    const TERMINAL = [
        'import board, os, displayio',
        'print("some text for the terminal")',
        's = os.statvfs("/")',
        'print("drive", s[0] * s[2])',
        'grid = [g for g in board.DISPLAY.root_group if isinstance(g, displayio.TileGrid)][-1]',
        'b = grid.bitmap',
        'print("tiles", grid.tile_width, grid.tile_height, "inked", sum(1 for x in range(b.width) for y in range(b.height) if b[x, y]) > 50)',
    ];
    out = await run(sim, TERMINAL);
    const size = Number((/drive (\d+)/.exec(out) || [])[1]);
    check(size > 12.5e6 && size <= 13 * 1024 * 1024, `CIRCUITPY as large as the real board's (${(size / 1048576).toFixed(2)} MB of 13)`, out);
    const again = await run(sim, TERMINAL);
    check(/tiles 8 16 inked True/.test(out) && /tiles 8 16 inked True/.test(again),
        'the terminal in /fonts/terminal.lvfontbin (8x16 cells), its glyphs read as text arrives, in the next program too', out + again);
    await sim.stop?.();
}

// "never" with a monitor.
sim = await board('hd', 'CIRCUITPY_PICODVI_ENABLE = "never"\n');
out = await run(sim, DISPLAY_INFO);
check(/display False 0 0 None/.test(out), 'a monitor and CIRCUITPY_PICODVI_ENABLE = "never": no display', out);
await sim.stop?.();

console.log(failed ? `== ${failed} failed` : '== all passed');
process.exit(failed ? 1 : 0);
