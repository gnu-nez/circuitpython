// The SSD1680 model's waveform table (js/devices/ssd1680-waveform.mjs), fed
// the way CircuitPython's driver feeds it, with the tables from the MagTag's
// board.c (read from it, so this follows board.c):
// - both of board.c's tables (the FPC-A005's and the FPC-7519's) give black,
//   dark grey, light grey and white for CircuitPython's four levels, from any
//   previous image (their reset phases erase it);
// - the same table with L0 and L3 swapped (a polarity mistake) shows black
//   and white the wrong way round;
// - a table without the reset phase leaves the old image showing through
//   (ghosting);
// - the timing groups give the frames exactly (174 and 262), and BUSY lasts
//   refreshMs (or the table's estimated time with tableTiming); the flash's
//   steps run during it;
// - a soft reset (0x12) goes back to the panel's own waveform;
// and the IL0373 (the original MagTag), with board.c's start sequence:
// - its tables give the four greys from any previous image; WW and BB
//   swapped shows black and white the wrong way round; a table without its
//   reset leaves ghosts;
// - BUSY lasts the tables' 102 frames at the PLL's 50 Hz, 2.04 s (or
//   refreshMs with tableTiming off); with REG_EN clear (OTP tables) the
//   levels come from the RAM bits; a hardware reset clears the tables.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SSD1680 } from '../../../js/devices/ssd1680.mjs';
import { IL0373 } from '../../../js/devices/il0373.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const boardC = readFileSync(path.join(here, '../../../boards/adafruit_magtag_2.9_grayscale/board.c'), 'utf8');
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
function lutOf(name) {
    const body = boardC.split(`const uint8_t ${name}[] = {`)[1].split('};')[0].replace(/\/\/[^\n]*/g, '');
    const bytes = body.match(/0x[0-9a-fA-F]+|\bDELAY\b|\d+/g).map((t) => t === 'DELAY' ? 0x80 : Number(t));
    const i = bytes.findIndex((b, k) => b === 0x32 && bytes[k + 1] === 0x00 && bytes[k + 2] === 0x99);
    return bytes.slice(i + 3, i + 3 + 153);
}
// A bus with just what the model uses: the D/C pin, BUSY, and the time.
function panel(options) {
    let dc = 0, now = 0;
    const bus = { readPin: () => dc, drivePin() {}, now: () => now };
    const p = new SSD1680({ cs: 8, dc: 7, reset: 6, busy: 5, sck: 36, mosi: 35 }, { userId: 0x00, ...options });
    p.attach(bus);
    const cmd = (c, data = []) => { dc = 0; p.spiTransfer([c], 1, 0, bus); if (data.length) { dc = 1; p.spiTransfer(data, data.length, 0, bus); } };
    const advance = (ms) => { now += ms; p.tick(now); };
    return { p, cmd, advance, now: () => now };
}
// CircuitPython's levels in RAM: a stripe of each of the four greys (luma bit 7 -> BW RAM, bit 6 -> red RAM).
function writeStripes(cmd, levels) {
    const bw = [], red = [];
    for (let y = 0; y < 296; y++) {
        for (let xb = 0; xb < 32; xb++) {
            const lvl = levels[Math.min(3, Math.floor(y / 74))];
            bw.push(lvl & 2 ? 0xff : 0x00); red.push(lvl & 1 ? 0xff : 0x00);
        }
    }
    cmd(0x11, [0x03]); cmd(0x44, [0, 31]); cmd(0x45, [0, 0, 39, 1]); cmd(0x4E, [0]); cmd(0x4F, [0, 0]);
    cmd(0x24, bw); cmd(0x4E, [0]); cmd(0x4F, [0, 0]); cmd(0x26, red);
}
const shown = (p) => [0, 1, 2, 3].map((k) => p.glass[(k * 74 + 10) * 128 + 20]);
function refreshWith(lut, levels, { before = null, options = {} } = {}) {
    const b = panel(options);
    if (before !== null) b.p.glass.fill(before);
    if (lut) b.cmd(0x32, lut);
    writeStripes(b.cmd, levels);
    b.cmd(0x22, [0xC7]); b.cmd(0x20);
    const busy = [];
    let mid = null;
    for (let t = 0; t < 8000 && b.p._busyUntil; t += 10) { b.advance(10); if (!mid && b.now() > 300) mid = b.p.visible().slice(); busy.push(1); }
    return { glass: shown(b.p), busyMs: busy.length * 10, waveform: b.p.waveform, mid, b };
}

for (const [name, frames] of [['ssd1680_display_start_sequence', 174], ['ssd1680_fpc7519_display_start_sequence', 262]]) {
    const lut = lutOf(name);
    const fromWhite = refreshWith(lut, [0, 1, 2, 3], { before: 3 });
    const fromBlack = refreshWith(lut, [0, 1, 2, 3], { before: 0 });
    check(JSON.stringify(fromWhite.glass) === '[0,1,2,3]' && JSON.stringify(fromBlack.glass) === '[0,1,2,3]',
        `${name}: CircuitPython's four levels come out black, dark grey, light grey, white, from white or black before (${fromWhite.glass}, ${fromBlack.glass})`);
    check(fromWhite.waveform.frames === frames && Math.abs(fromWhite.busyMs - 1000) <= 20,
        `${name}: ${fromWhite.waveform.frames} frames in the timing groups (estimated ${Math.round(fromWhite.waveform.ms)} ms); BUSY for refreshMs (${fromWhite.busyMs} ms)`);
    // L0 <-> L3 swapped: the polarity mistake board.c's comments describe.
    const swapped = lut.slice();
    for (let g = 0; g < 12; g++) [swapped[g], swapped[36 + g]] = [lut[36 + g], lut[g]];
    const wrong = refreshWith(swapped, [0, 1, 2, 3], { before: 3 });
    check(wrong.glass[0] === 3 && wrong.glass[3] === 0, `${name} with L0 and L3 swapped: black and white the wrong way round (${wrong.glass})`);
}
// No reset phase: only the default table's group 2 (the final drive), from a black image.
const lut = lutOf('ssd1680_display_start_sequence');
const noReset = lut.slice();
for (const g of [0, 1]) { for (let l = 0; l < 5; l++) noReset[l * 12 + g] = 0; for (let k = 0; k < 7; k++) noReset[60 + g * 7 + k] = 0; }
const ghost = refreshWith(noReset, [0, 1, 2, 3], { before: 0 });
check(ghost.glass[3] === 0 && ghost.glass[0] === 0, `a table without the reset phase: the old (black) image shows through where white was asked for (${ghost.glass})`);
// tableTiming: BUSY for the table's estimated time; the flash's steps during it.
const timed = refreshWith(lut, [0, 1, 2, 3], { before: 3, options: { tableTiming: true } });
check(Math.abs(timed.busyMs - timed.waveform.ms) <= 20 && timed.mid && timed.mid.some((v, i) => v !== timed.b.p.glass[i]),
    `tableTiming: BUSY for the table's estimated ${Math.round(timed.waveform.ms)} ms (${timed.busyMs} ms), and the flash shows other images on the way`);
// A soft reset: the panel's own waveform again.
const b = panel({});
b.cmd(0x32, lut); b.cmd(0x12); b.advance(20);
check(b.p.lut === null && b.p.waveform === null, 'a soft reset (0x12) goes back to the panel\'s own waveform');
// ── the IL0373 ──
const ilSeq = (() => {
    const body = boardC.split('const uint8_t il0373_display_start_sequence[] = {')[1].split('};')[0].replace(/\/\/[^\n]*/g, '');
    const tok = body.match(/0x[0-9a-fA-F]+|\bDELAY\b(\s*\|\s*\d+)?|\d+/g).map((t) => /DELAY/.test(t) ? 0x80 | Number(t.split('|')[1] || 0) : Number(t));
    const out = []; let i = 0;
    while (i < tok.length) { const n = tok[i + 1] & 0x7F; out.push([tok[i], tok.slice(i + 2, i + 2 + n)]); i += 2 + n + ((tok[i + 1] & 0x80) ? 1 : 0); }
    return out;
})();
function ilRefresh(seq, levels, { before = null, options = {}, reset = false } = {}) {
    let dc = 0, now = 0;
    const bus = { readPin: () => dc, drivePin() {}, now: () => now };
    const p = new IL0373({ cs: 8, dc: 7, reset: 6, busy: 5, sck: 36, mosi: 35 }, options);
    p.attach(bus);
    const cmd = (c, data = []) => { dc = 0; p.spiTransfer([c], 1, 0, bus); if (data.length) { dc = 1; p.spiTransfer(data, data.length, 0, bus); } };
    if (before !== null) p.glass.fill(before);
    for (const [c, a] of seq) cmd(c, a);
    if (reset) p.onPinChanged(6, 0, bus);
    const d1 = [], d2 = [];
    for (let y = 0; y < 296; y++) for (let xb = 0; xb < 16; xb++) { const l = levels[Math.min(3, Math.floor(y / 74))]; d1.push(l & 2 ? 0xFF : 0); d2.push(l & 1 ? 0xFF : 0); }
    cmd(0x10, d1); cmd(0x13, d2); cmd(0x12);
    let busyMs = 0;
    while (p._busyUntil && busyMs < 10000) { now += 10; p.tick(now); busyMs += 10; }
    return { glass: [0, 1, 2, 3].map((k) => p.glass[(k * 74 + 10) * 128 + 20]), busyMs, p };
}
const ilWhite = ilRefresh(ilSeq, [0, 1, 2, 3], { before: 3 }), ilBlack = ilRefresh(ilSeq, [0, 1, 2, 3], { before: 0 });
check(JSON.stringify(ilWhite.glass) === '[0,1,2,3]' && JSON.stringify(ilBlack.glass) === '[0,1,2,3]',
    `IL0373, board.c's tables: black, dark grey, light grey, white, from white or black before (${ilWhite.glass}, ${ilBlack.glass})`);
check(ilWhite.p.waveform.frames === 102 && ilWhite.p.waveform.hz === 50 && Math.abs(ilWhite.busyMs - 2040) <= 20,
    `IL0373: ${ilWhite.p.waveform.frames} frames at ${ilWhite.p.waveform.hz} Hz (the PLL's 0x3C); BUSY for ${ilWhite.busyMs} ms`);
const swapIl = ilSeq.map(([c, a]) => [c === 0x21 ? 0x24 : c === 0x24 ? 0x21 : c, a]);
const ilWrong = ilRefresh(swapIl, [0, 1, 2, 3], { before: 3 });
check(ilWrong.glass[0] === 3 && ilWrong.glass[3] === 0, `IL0373 with WW and BB swapped: black and white the wrong way round (${ilWrong.glass})`);
// A weak table without its reset: each table's last group only, at a quarter
// of its frames (board.c's last group alone, 20 frames at 11 V, still switches
// black to white fully).  From black, white then comes out grey: a ghost.
const weak = ilSeq.map(([c, a]) => [c, (c >= 0x20 && c <= 0x24)
    ? [a[18], ...a.slice(19, 23).map((f) => (f ? Math.max(1, Math.round(f / 4)) : 0)), a[23], ...new Array(a.length - 6).fill(0)] : a]);
const ilGhost = ilRefresh(weak, [0, 1, 2, 3], { before: 0 });
const ilClean = ilRefresh(weak, [0, 1, 2, 3], { before: 3 });
check(ilGhost.glass[3] !== 3 && ilClean.glass[3] === 3, `IL0373, a weak table without its reset: white over black comes out ${ilGhost.glass[3]}, over white ${ilClean.glass[3]} (the old image shows through)`);
const ilFixed = ilRefresh(ilSeq, [0, 1, 2, 3], { before: 3, options: { tableTiming: false } });
const otp = ilRefresh(ilSeq.map(([c, a]) => [c, c === 0x00 ? [a[0] & ~0x20] : a]), [0, 1, 2, 3], { before: 3 });
const afterReset = ilRefresh(ilSeq, [0, 1, 2, 3], { before: 3, reset: true });
check(Math.abs(ilFixed.busyMs - 1000) <= 20 && otp.p.waveform === null && JSON.stringify(otp.glass) === '[0,1,2,3]' && Math.abs(otp.busyMs - 1000) <= 20
    && Object.keys(afterReset.p.luts).length === 0 && afterReset.p.panelSetting === 0x0F,
    `IL0373: tableTiming off gives refreshMs (${ilFixed.busyMs} ms); OTP tables (REG_EN clear) map the RAM bits directly; a hardware reset clears the tables`);

console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
