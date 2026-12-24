// Adafruit's Fruit Jam library (adafruit_fruitjam, from the bundle) on the simulated Fruit Jam, as the board's guides
// use it: request_display_config (a picodvi.Framebuffer made the board's display through supervisor.runtime.display),
// Peripherals (the buttons, the five NeoPixels, the TLV320 DAC's volume and output), and the FruitJam class (its
// graphics on the DVI display, set_text, the ESP32-C6 joining the network from settings.toml and fetching text from a
// server).  (Peripherals' microSD card: test_storage.mjs.)
//   node sim_tests/boards/adafruit_fruit_jam/test_library.mjs   (from ports/wasm, the Fruit Jam built; CPWASM_BUNDLE_LIB)
import http from 'node:http';
import path from 'node:path';
import { cpSync, writeFileSync } from 'node:fs';
import { tempDir } from '../../tmpdir.mjs';
import { Simulator } from '../../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok || !detail ? '' : `\n     ${detail}`}`); if (!ok) failed++; };
const lib = process.env.CPWASM_BUNDLE_LIB;
if (!lib) { console.log('== skipped: CPWASM_BUNDLE_LIB (the bundle\'s lib) not set'); process.exit(0); }

const web = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('Jam on!'); });
await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
const port = web.address().port;

const drive = await tempDir('fruit-jam-library-');
for (const m of ['adafruit_fruitjam', 'adafruit_portalbase', 'adafruit_esp32spi', 'adafruit_connection_manager.py', 'adafruit_requests.py',
    'adafruit_ntp.py', 'adafruit_sdcard.py', 'adafruit_tlv320.py', 'adafruit_simplemath.py', 'neopixel.py', 'adafruit_pixelbuf.py',
    'adafruit_bus_device', 'adafruit_imageload', 'adafruit_bitmap_font', 'adafruit_display_text', 'adafruit_fakerequests.py', 'adafruit_io',
    'adafruit_minimqtt', 'adafruit_ticks.py']) cpSync(path.join(lib, m), path.join(drive, 'lib', m), { recursive: true });
writeFileSync(path.join(drive, 'settings.toml'), 'CIRCUITPY_WIFI_SSID = "jam-network"\nCIRCUITPY_WIFI_PASSWORD = "secret"\n');
const sim = new Simulator({ board: 'adafruit_fruit_jam', drive, network: { allow: ['127.0.0.1'] } });
await sim.start();
async function run(lines, { during = null } = {}) {
    await sim.writeDriveFile('t.py', lines.join('\n'));
    sim.readConsole();
    sim.runFile('/t.py');
    if (during) await during();
    await sim.waitFor({ timeoutMs: 60000, minMs: 50, until: () => sim.state().phase !== 'code' });
    return sim.readConsole();
}

// ── request_display_config and Peripherals ──
let pixels = '';
let out = await run([
    'import supervisor, time',
    'from adafruit_fruitjam.peripherals import Peripherals, request_display_config, get_display_config',
    'print("at boot", get_display_config())',
    'request_display_config(320, 240)',
    'print("asked", get_display_config(), supervisor.runtime.display.width)',
    'p = Peripherals()',
    'print("ready")',
    'while not p.button2:',
    '    pass',
    'print("buttons", p.button1, p.button2, p.button3, p.any_button_pressed)',
    'p.neopixels.fill((0, 40, 0))',
    'p.neopixels.show()',
    'p.audio_output = "speaker"',
    'p.volume = 0.5',
    'print("audio", p.audio_output, p.volume)',
    'time.sleep(0.5)',
], { during: async () => {
    await sim.waitFor({ timeoutMs: 20000, pattern: /ready|Error/ });
    sim.devices.buttons.BUTTON2.press();
    await sim.waitFor({ timeoutMs: 300, minMs: 300 });
    sim.devices.buttons.BUTTON2.release();
    await sim.waitFor({ timeoutMs: 5000, pattern: /audio speaker|Error/, from: 0 });
    pixels = sim.devices.pixels.colors.map((c) => c.join(',')).join(' ');
} });
const mode = sim.devices.dvi.mode;
check(/at boot \(720, 400, 8\)/.test(out) && /asked \(320, 240, 16\) 320/.test(out) && mode.width === 320 && mode.height === 240 && mode.depth === 16,
    `request_display_config(320, 240): from the boot display (720x400, 8-bit) to a 320x240 16-bit framebuffer the monitor shows (${mode.width}x${mode.height}, ${mode.depth}-bit)`, out);
const levels = sim.devices.dac.levels();
check(/buttons False True False True/.test(out) && pixels === '0,40,0 0,40,0 0,40,0 0,40,0 0,40,0'
    && /audio speaker 0.5/.test(out) && levels.speaker.on && !levels.headphone.on,
    `Peripherals: BUTTON2 held read as button2; the five NeoPixels green (${pixels}); the DAC set to the speaker (speaker ${levels.speaker.on ? 'on' : 'off'}, headphones ${levels.headphone.on ? 'on' : 'off'})`, out);

// ── The FruitJam class: graphics, text, the network ──
out = await run([
    'from adafruit_fruitjam import FruitJam',
    `fj = FruitJam(url="http://127.0.0.1:${port}/jam", text_position=(10, 20), text_color=0xFFFFFF, default_bg=0x000044)`,
    'print("display", fj.display.width, fj.display.height)',
    'fj.set_text("Hello Fruit Jam")',
    'print("fetched", fj.fetch())',
    'print("connected", fj.network.is_connected)',
]);
check(/display 320 240/.test(out) && /Connecting to AP jam-network/.test(out) && /fetched Jam on!/.test(out) && /connected True/.test(out),
    'the FruitJam class: its graphics on the display in use (320x240: the one the last program asked for, which outlives it, as on the board), set_text; fetch() joins the network from settings.toml through the ESP32-C6 and gets the text from a server', out);

sim.close();
web.close();
console.log(failed ? `== ${failed} failed` : '== all passed');
process.exit(failed ? 1 : 0);
