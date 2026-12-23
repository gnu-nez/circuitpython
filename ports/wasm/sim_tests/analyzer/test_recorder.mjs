// The logic analyzer's recorder (js/analyzer/recorder.mjs) on simulated boards:
//   the MagTag: I2C (the LIS3DH's WHO_AM_I read, an address no device answers), the red LED
//   toggled every 20 ms, the NeoPixels;
//   the generic board: UART text at 9600 baud, SPI at 500 kHz in mode 2, PWM at 1 kHz, 25%.
// Checks the decoding (bytes, addresses, ACK/NACK, characters, colours), the timing (the bit
// rates the buses were set up with) and the waveforms' shape (a START: SDA falls while SCL is
// high; SCK idles high in mode 2; the PWM's period and duty).
//   node sim_tests/analyzer/test_recorder.mjs
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../mcp/simulator.mjs';
import { LogicRecorder } from '../../js/analyzer/recorder.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };

async function runOn(board, code, wasmPath, setup) {
    const drive = tempDir('la-');
    writeFileSync(path.join(drive, 'code.py'), code);
    const sim = new Simulator({ board, drive, wasmPath });
    await sim.start();
    const rec = new LogicRecorder(sim.bus);
    rec.start();
    setup?.(sim.bus);
    sim.runFile('/code.py');
    const t0 = performance.now();
    while (!/done/.test(sim.log) && performance.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 50));
    rec.stop();
    sim.close();
    return { rec, log: sim.log };
}

// ── the MagTag ──
{
    const { rec, log } = await runOn('adafruit_magtag_2.9_grayscale', `import board, time, digitalio, neopixel_write
i2c = board.I2C()
while not i2c.try_lock():
    pass
buf = bytearray(1)
i2c.writeto_then_readfrom(0x19, bytes([0x0F]), buf)
print("whoami", hex(buf[0]))
try:
    i2c.writeto(0x42, b"\\x00")
except OSError:
    print("0x42 nack")
i2c.unlock()
led = digitalio.DigitalInOut(board.LED)
led.switch_to_output()
for v in (1, 0, 1, 0):
    led.value = v
    time.sleep(0.02)
power = digitalio.DigitalInOut(board.NEOPIXEL_POWER)
power.switch_to_output(False)
px = digitalio.DigitalInOut(board.NEOPIXEL)
px.switch_to_output()
neopixel_write.neopixel_write(px, bytes([0x10, 0x20, 0x30, 0xFF, 0x00, 0x80]))
print("done")
`, 'build-adafruit_magtag_2.9_grayscale-browser/circuitpython.wasm');
    check(/whoami 0x33/.test(log) && /0x42 nack/.test(log), `the program ran (WHO_AM_I 0x33, 0x42 not answered)`);
    const SCL = 34, SDA = 33;
    const sdaRole = rec.role(SDA);
    check(sdaRole.kind === 'i2c' && sdaRole.line === 'SDA' && sdaRole.scl === SCL && rec.clockFor(SDA) === SCL,
        `SDA's role from hw.i2c_bus: ${JSON.stringify(sdaRole)}; its reference clock SCL (GPIO${rec.clockFor(SDA)})`);
    const who = rec.events.find((e) => e.kind === 'i2c' && e.address === 0x19 && e.write.length === 1 && e.write[0] === 0x0F);
    const nack = rec.events.find((e) => e.kind === 'i2c' && e.address === 0x42);
    const dec = who ? rec.decode(SDA, who.t, who.t1).map((d) => d.text) : [];
    check(dec.join(' ') === 'S 0x19 W A 0x0F A Sr 0x19 R A 0x33 N P' && nack && !nack.ack && rec.decode(SDA, nack.t, nack.t1).map((d) => d.text).join(' ') === 'S 0x42 W N P',
        `I2C decoded: "${dec.join(' ')}"; the unanswered address: "${nack ? rec.decode(SDA, nack.t, nack.t1).map((d) => d.text).join(' ') : '-'}"`);
    const us = who ? (who.t1 - who.t) * 1000 : 0;
    check(Math.abs(us - 39 * (1e6 / (sdaRole.frequency || 100000))) < 1, `the read takes 39 bit times at ${sdaRole.frequency} Hz: ${us.toFixed(1)} us`);
    // A START: SDA falls while SCL is high.
    const sda = rec.edges(SDA, who.t - 0.001, who.t1 + 0.001), scl = rec.edges(SCL, who.t - 0.001, who.t1 + 0.001);
    const levelAt = (sig, t) => { let v = sig.level; for (const [et, ev] of sig.edges) { if (et > t) break; v = ev; } return v; };
    const fall = sda.edges.find(([, v]) => v === 0);
    check(sda.level === 1 && fall && levelAt(scl, fall[0]) === 1 && scl.edges.length >= 70,
        `the drawn waveform: SDA idles high and first falls with SCL high (a START), SCL ${scl.edges.length} edges, SDA ${sda.edges.length}`);
    // switch_to_output() drives it low first, then the four settings 20 ms apart.
    const led = rec.events.filter((e) => e.kind === 'out' && e.pin === 13);
    const sets = led.slice(1), gaps = sets.slice(1).map((e, i) => e.t - sets[i].t);
    check(led.map((e) => e.level).join('') === '01010' && gaps.length === 3 && gaps.every((g) => g > 15 && g < 60),
        `the LED's real edges: ${led.map((e) => e.level).join('')} (low from switch_to_output, then the settings ${gaps.map((g) => g.toFixed(0)).join(', ')} ms apart)`);
    // (The program's write: the first that isn't all black.  Before it, CircuitPython's status LED clears the status
    // NeoPixels at the start, as on a board, which an analyzer there captures first too.)
    const pe = rec.events.filter((e) => e.kind === 'pixels').find((e) => rec.decode(e.pin, e.t, e.t1).some((d) => d.text !== '#000000'));
    const pdec = pe ? rec.decode(pe.pin, pe.t, pe.t1).map((d) => d.text) : [];
    check(pdec.join(' ') === '#201030 #00ff80', `NeoPixel data decoded (GRB bytes as #rrggbb): ${pdec.join(' ')}`);
    // A trigger on a filter's match: the first transaction it matches.
    const onRead = rec.findTrigger({ kind: 'filter', filter: { kind: 'i2c', address: 0x19, rw: 'r', register: null } }, rec.t0);
    const on42 = rec.findTrigger({ kind: 'filter', filter: { kind: 'i2c', address: 0x42, rw: null, register: null } }, rec.t0);
    check(who && nack && onRead === who.t && on42 === nack.t, `a trigger on a filter's match: reads from 0x19 at the WHO_AM_I read, 0x42 at its NACK`);
    const summary = rec.summary().join('\n');
    check(/I2C GPIO34: 0x19 write \[0x0F\] read \[0x33\]/.test(summary) && /0x42 NACK/.test(summary), 'the text summary has both transactions');
}

// ── the generic board ──
{
    const { rec, log } = await runOn('generic', `import busio, pwmio, time, microcontroller as mc
uart = busio.UART(mc.pin.GPIO4, mc.pin.GPIO5, baudrate=9600)
uart.write(b"Hi")
spi = busio.SPI(mc.pin.GPIO10, MOSI=mc.pin.GPIO11, MISO=mc.pin.GPIO12)
while not spi.try_lock():
    pass
spi.configure(baudrate=500000, polarity=1, phase=0)
spi.write(bytes([0xA5, 0x0F]))
import digitalio
cs = digitalio.DigitalInOut(mc.pin.GPIO13)
cs.switch_to_output(True)
cs.value = False
spi.write(bytes([0x11, 0x22, 0x33, 0x44]))
cs.value = True
spi.unlock()
pwm = pwmio.PWMOut(mc.pin.GPIO20, frequency=1000, duty_cycle=16384)
time.sleep(0.05)
print("done")
`, 'build-standard-sdk34/circuitpython.wasm');
    check(/done/.test(log), 'the generic program ran');
    const ue = rec.events.find((e) => e.kind === 'uart');
    const udec = ue ? rec.decode(4, ue.t, ue.t1).map((d) => d.text) : [];
    check(udec.join(' ') === "'H' 'i'" && Math.abs((ue.t1 - ue.t) - 20 / 9.6) < 0.01, `UART decoded: ${udec.join(' ')}, ${ue ? (ue.t1 - ue.t).toFixed(3) : '-'} ms for 20 bits at 9600`);
    const tx = rec.edges(4, ue.t - 0.01, ue.t1 + 0.01);
    check(tx.level === 1 && tx.edges[0][1] === 0, 'UART TX idles high and starts with a start bit (low)');
    const se = rec.events.find((e) => e.kind === 'spi' && e.write[0] === 0xA5);
    const sck = se ? rec.edges(10, se.t - 0.001, se.t1 + 0.001) : null;
    const mosi = se ? rec.decode(11, se.t, se.t1).map((d) => d.text) : [];
    check(se && rec.role(10).polarity === 1 && sck.level === 1 && sck.edges.length >= 32 && mosi.join(' ') === '0xA5 0x0F' && Math.abs((se.t1 - se.t) * 1000 - 32) < 0.5,
        `SPI in mode 2 at 500 kHz: SCK idles ${sck?.level}, ${sck?.edges.length} edges; MOSI decoded ${mosi.join(' ')}; ${se ? ((se.t1 - se.t) * 1000).toFixed(1) : '-'} us`);
    // One timeline: CS raised in code right after an SPI write comes after the write's drawn end
    // (the program can't run on before the call returns), not in the middle of it.
    const big = rec.events.find((e) => e.kind === 'spi' && e.write[0] === 0x11);
    // In program order: the last CS low recorded before the write, the first CS high after it.
    const at = rec.events.indexOf(big);
    const csAt = (e) => e.kind === 'out' && e.pin === 13;
    const fallE = rec.events.slice(0, at).filter((e) => csAt(e) && e.level === 0).pop(), riseE = rec.events.slice(at + 1).find((e) => csAt(e) && e.level === 1);
    const fall = fallE ? [fallE.t, 0] : null, rise = riseE ? [riseE.t, 1] : null;
    check(big && fall && rise && fall[0] <= big.t && rise[0] >= big.t1,
        `CS around an SPI write: low ${big && fall ? ((big.t - fall[0]) * 1000).toFixed(1) : '-'} us before it, high ${big && rise ? ((rise[0] - big.t1) * 1000).toFixed(1) : '-'} us after its drawn end (${big ? ((big.t1 - big.t) * 1000).toFixed(0) : '-'} us)`);
    const pw = rec.events.find((e) => e.kind === 'pwm' && e.pin === 20);
    const w = pw ? rec.edges(20, pw.t + 10, pw.t + 15) : null;
    const rises = w ? w.edges.filter(([, v]) => v === 1).map(([t]) => t) : [];
    const period = rises.length > 1 ? (rises[rises.length - 1] - rises[0]) / (rises.length - 1) : 0;
    const highs = w ? w.edges.map((e, i) => (e[1] === 1 && w.edges[i + 1] ? w.edges[i + 1][0] - e[0] : null)).filter((x) => x !== null) : [];
    check(Math.abs(period - 1) < 1e-6 && highs.length && Math.abs(highs[0] - 0.25) < 1e-3, `PWM: ${period.toFixed(3)} ms period, ${highs[0]?.toFixed(3)} ms high (25%)`);
}

// ── a UART's baud rate changed while it runs (review finding R46) ──
// The bus, the logic analyzer and the devices take the new rate: the bytes written after it are
// drawn and decoded at it, those before at the old one.
{
    const told = [];
    const { rec, log } = await runOn('generic', `import busio, time, microcontroller as mc
uart = busio.UART(mc.pin.GPIO4, mc.pin.GPIO5, baudrate=9600)
uart.write(b"Hi")
uart.baudrate = 115200
uart.write(b"Yo")
print("baudrate", uart.baudrate)
time.sleep(0.05)
print("done")
`, 'build-standard-sdk34/circuitpython.wasm', (bus) => bus.addPinDevice({
        onUartOpen(port, tx, rx, baud) { told.push(`open ${baud}`); },
        onUartBaudrate(port, baud) { told.push(`baudrate ${baud}`); },
    }));
    const [hi, yo] = rec.events.filter((e) => e.kind === 'uart' && e.pin === 4);
    const text = (e) => (e ? rec.decode(4, e.t, e.t1).map((d) => d.text).join(' ') : '-');
    const ms = (e) => (e ? (e.t1 - e.t).toFixed(3) : '-');
    check(/baudrate 115200/.test(log) && hi && text(hi) === "'H' 'i'" && hi.baud === 9600 && Math.abs((hi.t1 - hi.t) - 20 / 9.6) < 0.01,
        `before the change: ${text(hi)} at ${hi?.baud} baud, ${ms(hi)} ms for 20 bits`);
    check(yo && text(yo) === "'Y' 'o'" && yo.baud === 115200 && Math.abs((yo.t1 - yo.t) - 20 / 115.2) < 0.001,
        `after the change: ${text(yo)} at ${yo?.baud} baud, ${ms(yo)} ms for 20 bits (${(20 / 115.2).toFixed(3)} at 115200)`);
    check(rec.role(4).baud === 115200 && /at 115200 baud/.test(rec.notes(4).join(' ')), `the analyzer's notes give the new rate: ${rec.notes(4)[0]}`);
    check(told.join(', ') === 'open 9600, baudrate 115200', `the device on the UART was told: ${told.join(', ')}`);
}

// ── the IR carrier (the CPX's IR_TX) ──
{
    const { rec, log } = await runOn('circuitplayground_express', `import board, pulseio, array, time
p = pulseio.PulseOut(board.IR_TX, frequency=38000, duty_cycle=2 ** 15)
p.send(array.array("H", [900, 450, 560, 560, 560]))
time.sleep(0.05)
print("done")
`);
    const e = rec.events.find((x) => x.kind === 'pulses');
    const mark = e ? rec.edges(e.pin, e.t - 0.001, e.t + 0.9 * 0.999).edges : [];
    const rises = mark.filter(([, v]) => v === 1).map(([t]) => t);
    const gaps = rises.slice(1).map((t, i) => (t - rises[i]) * 1000);
    const hi = mark.length > 1 ? (mark[1][0] - mark[0][0]) * 1000 : 0;
    const space = e ? rec.edges(e.pin, e.t + 0.9 + 0.01, e.t + 0.9 + 0.44).edges : null;
    check(e && e.frequency === 38000 && rises.length >= 30 && gaps.every((g) => Math.abs(g - 26.3) < 0.2) && Math.abs(hi - 13.2) < 0.3 && space && space.length === 0,
        `IR carrier: the first mark (900 µs) is ${rises.length} periods of ${gaps.length ? gaps[0].toFixed(1) : '?'} µs, high ${hi.toFixed(1)} µs each (38 kHz, 50%); the space after it is low (${space ? space.length : '?'} edges) ${/done/.test(log) ? '' : '(no "done")'}`);
}

// ── the 8-bit parallel display bus (the PyPortal's ILI9341) ──
{
    const { rec, log } = await runOn('adafruit_pyportal', `import board, displayio, time
g = displayio.Group()
b = displayio.Bitmap(20, 20, 2)
pal = displayio.Palette(2)
pal[1] = 0xF81F
for x in range(20):
    b[x, x] = 1
g.append(displayio.TileGrid(b, pixel_shader=pal))
board.DISPLAY.root_group = g
board.DISPLAY.refresh()
time.sleep(0.1)
print("done")
`);
    const e = rec.events.find((x) => x.kind === 'parallel' && !x.command && x.length >= 16 && x.bytes);
    const bus = e ? rec.bus.parallelBuses.get(e.data0) : null;
    const n = 16, end = e ? e.t + n * e.bitMs - e.bitMs / 4 : 0;
    const wr = e ? rec.edges(bus.write, e.t - e.bitMs / 4, end).edges : [];
    // (CS and DC as they are during the transfer: CS stays low across a command and its data, as
    // displayio keeps it, and DC was already high after a data transfer.)
    const during = (pin) => { const sig = rec.edges(pin, e.t - e.bitMs, e.t + e.bitMs / 4); return sig.edges.length ? sig.edges.at(-1)[1] : sig.level; };
    const cs = e ? during(bus.cs) : null;
    const dc = e ? during(bus.command) : null;
    const d0sig = e ? rec.edges(e.data0, e.t - e.bitMs / 4, end) : { edges: [], level: 0 }, d0 = d0sig.edges;
    let level = d0sig.level, changes = 0;
    if (e) for (let i = 0; i < n; i++) { const v = e.bytes[i] & 1; if (v !== level) changes++; level = v; }
    check(e && bus && wr.filter(([, v]) => v === 0).length === n && wr.filter(([, v]) => v === 1).length >= n - 1
        && cs === 0 && dc === 1 && d0.length === changes,
        `parallel bus: a data transfer of ${e ? e.length : '?'} bytes at ${e ? (1 / e.bitMs / 1000).toFixed(0) : '?'} MHz: ${wr.filter(([, v]) => v === 0).length} WR strobes for its first ${n} bytes, CS ${cs === 0 ? 'low' : 'HIGH'}, DC ${dc === 1 ? 'high (data)' : 'LOW'}, D0 following the bytes (${d0.length} changes, ${changes} expected) ${/done/.test(log) ? '' : '(no "done")'}`);
    check(!rec.notes(e ? e.data0 : 0).some((t) => /Not captured/.test(t)), 'the parallel bus pins are captured now (no "not captured" note)');
}

// ── rp2pio state machines (the Pico 2 W): drawn by running their programs (js/analyzer/pio-emu.mjs) ──
{
    const { rec, log } = await runOn('raspberry_pi_pico2_w', `import board, rp2pio, array, time
sq = rp2pio.StateMachine(array.array("H", [65281, 65280]), frequency=1_000_000, first_set_pin=board.GP2)
tx = rp2pio.StateMachine(array.array("H", [24577, 45122]), frequency=1_000_000, first_out_pin=board.GP3,
                         first_sideset_pin=board.GP4, sideset_pin_count=1, auto_pull=True, pull_threshold=8,
                         out_shift_right=False)
time.sleep(0.01)
tx.write(bytes([0xA5]))
time.sleep(0.01)
print("done")
`);
    const starts = rec.events.filter((x) => x.kind === 'pio' && x.op === 0);
    const sq = starts[0], w = rec.events.find((x) => x.kind === 'pio' && x.op === 1);
    const wave = sq ? rec.edges(2, sq.t + 0.5, sq.t + 1.5).edges : [];
    const gaps = wave.slice(1).map(([t], i) => (t - wave[i][0]) * 1000);
    check(wave.length >= 30 && gaps.every((g) => Math.abs(g - 32) < 0.01) && rec.role(2).kind === 'pio',
        `rp2pio, free-running (set pins with [31] delays at 1 MHz): GP2 changes every ${gaps.length ? gaps[0].toFixed(1) : '?'} µs, ${wave.length} edges in 1 ms`);
    const data = w ? rec.edges(3, w.t - 0.001, w.t + 0.02).edges : [], clock = w ? rec.edges(4, w.t - 0.001, w.t + 0.02).edges : [];
    const bits = data.map(([t, v]) => `${Math.round((t - w.t) * 1000)}:${v}`).join(' ');
    check(bits === '0:1 2:0 4:1 6:0 10:1 12:0 14:1' && clock.filter(([, v]) => v === 1).length === 8 && w.itemsize === 1,
        `rp2pio, a write (0xA5, autopull 8 bits MSB first, side-set clock): GP3 ${bits} µs, GP4 ${clock.filter(([, v]) => v === 1).length} rising ${/done/.test(log) ? '' : '(no "done")'}`);
    check(!rec.notes(3).some((t) => /Not captured/.test(t)) && rec.notes(3).some((t) => /running its program/.test(t)), 'rp2pio pins are drawn now (the note says how)');
}

console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
