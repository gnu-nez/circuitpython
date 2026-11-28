// The Pico guides' other parts, through the bundle's libraries: an SSD1327 grayscale OLED (drawn upright),
// an AW9523 expander (its chip id, an output, an input pressed), an IS31FL3731 matrix (a pixel set and
// seen), an MCP2515 CAN controller in loopback (a standard and an extended message back, and a listener's
// filter taking one ID and refusing another).  CPWASM_BUNDLE_LIB: the bundle's lib/.
//   node sim_tests/boards/raspberry_pi_pico2_w/test_parts2.mjs     (from ports/wasm, after building the Pico 2 W)
import { tempDir } from '../../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, mkdir, cp } from 'node:fs/promises';
import { Simulator } from '../../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const lib = process.env.CPWASM_BUNDLE_LIB;
if (!lib) { console.log('FAIL CPWASM_BUNDLE_LIB is not set (the Adafruit bundle\'s lib/)'); process.exit(1); }
const drive = await tempDir('pico2w-parts2-');
await mkdir(path.join(drive, 'lib'));
for (const l of ['adafruit_ssd1327.py', 'adafruit_aw9523.py', 'adafruit_is31fl3731', 'adafruit_mcp2515', 'adafruit_bus_device', 'adafruit_register']) {
    await cp(path.join(lib, l), path.join(drive, 'lib', l), { recursive: true }).catch(() => {});
}
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive, custom: { format: 'cpwasm-custom-board/1', name: 'Pico 2 W, the parts', base: 'raspberry_pi_pico2_w',
    parts: [{ id: 'oled', type: 'ssd1327' }, { id: 'aw', type: 'aw9523' }, { id: 'matrix', type: 'is31fl3731' }, { id: 'can', type: 'mcp2515', pins: { cs: 'GP20' } }] } });
await sim.start();
await sim.writeDriveFile('t.py', [
    'import time, board, busio, displayio, i2cdisplaybus, digitalio, adafruit_ssd1327, adafruit_aw9523',
    'from adafruit_is31fl3731.matrix import Matrix',
    'from adafruit_mcp2515 import MCP2515',
    'from adafruit_mcp2515.canio import Message, Match',
    'displayio.release_displays()',
    'i2c = board.STEMMA_I2C()',
    'display = adafruit_ssd1327.SSD1327(i2cdisplaybus.I2CDisplayBus(i2c, device_address=0x3D), width=128, height=128)',
    'g = displayio.Group(); bm = displayio.Bitmap(64, 32, 2); pal = displayio.Palette(2); pal[1] = 0xFFFFFF; bm.fill(1)',
    'g.append(displayio.TileGrid(bm, pixel_shader=pal)); display.root_group = g; display.refresh()',
    'aw = adafruit_aw9523.AW9523(i2c)',
    'out = aw.get_pin(0); out.switch_to_output(value=True)',
    'key = aw.get_pin(9); key.switch_to_input()',
    'print("aw before:", key.value)',
    'm = Matrix(i2c, address=0x74)',
    'm.pixel(3, 2, 200)',
    'can = MCP2515(busio.SPI(board.GP18, board.GP19, board.GP16), digitalio.DigitalInOut(board.GP20), loopback=True, silent=True)',
    'got = []',
    'with can.listen(timeout=0.5) as listener:',
    '    for msg in (Message(id=0x123, data=b"std"), Message(id=0x1234ABCD, data=b"extended", extended=True)):',
    '        print("sent:", can.send(msg))',
    '        while listener.in_waiting():',
    '            r = listener.receive(); got.append((hex(r.id), bytes(r.data)))',
    'print("can:", got)',
    'kept = []',
    'with can.listen(matches=[Match(0x321)], timeout=0.5) as listener:',
    '    for msg in (Message(id=0x321, data=b"yes"), Message(id=0x456, data=b"no")):',
    '        can.send(msg)',
    '        while listener.in_waiting():',
    '            kept.append(hex(listener.receive().id))',
    'print("filtered:", kept)',
    'kept2 = []',
    'with can.listen(matches=[Match(0x321), Match(0x100, mask=0x700)], timeout=0.5) as listener:',
    '    for msg in (Message(id=0x321, data=b"a"), Message(id=0x456, data=b"b"), Message(id=0x1AB, data=b"c")):',
    '        can.send(msg)',
    '        while listener.in_waiting():',
    '            kept2.append(hex(listener.receive().id))',
    'print("two masks:", kept2)',
    'print("drawn"); time.sleep(1)',
    'print("aw after:", key.value)',
].join('\n'));
sim.runFile('/t.py');
await sim.waitFor({ timeoutMs: 30000, minMs: 50, pattern: /drawn|Error/ });
const { oled, aw, matrix } = sim.devices.custom;
let left = 0, other = 0;
for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) { const v = oled.level(x, y) > 0; if (x < 64 && y < 32) left += v; else other += v; }
const pin0 = aw.pins()[0];
aw.setInput(9, 0);                                         // the key pressed (the Parts card's hold control)
await sim.waitFor({ timeoutMs: 20000, minMs: 50, until: () => sim.state().phase !== 'code' });
const out = sim.readConsole({ all: true });
sim.close();
check(left === 2048 && other === 0, `an SSD1327 through adafruit_ssd1327: a white 64x32 at the top left, upright (${left} of 2048, ${other} elsewhere)`);
check(!pin0.input && pin0.level === 1 && /aw before: True/.test(out) && /aw after: False/.test(out), 'an AW9523: adafruit_aw9523 finds its chip id; an output set; an input high, then low when pressed');
check(matrix.level(3, 2) === 200 && matrix.level(4, 2) === 0, `an IS31FL3731 through adafruit_is31fl3731: pixel (3, 2) at 200, its neighbour dark (${matrix.level(3, 2)})`);
check(/can: \[\('0x123', b'std'\), \('0x1234abcd', b'extended'\)\]/.test(out) && (out.match(/sent: True/g) || []).length === 2, 'an MCP2515 in loopback: a standard and an extended message sent and received back');
// One match: adafruit_mcp2515 means to close the second receive buffer ("set the unused masks to prevent
// them from leaking packets") but finds the same mask in use and writes none, so mask 1 stays 0 and that
// buffer takes any standard ID, as a real MCP2515 does (the archive's candidate issue M).
check(/filtered: \['0x321', '0x456'\]/.test(out) && /using unused mask index: 1/.test(out), 'one match: 0x321 taken, and 0x456 too, through the second buffer whose mask the library leaves at 0 (as on the chip)');
check(/two masks: \['0x321', '0x1ab'\]/.test(out), 'two masks set (0x321 exactly; 0x100 under 0x700): 0x321 and 0x1AB taken, 0x456 refused');
if (failed) console.log(out);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
