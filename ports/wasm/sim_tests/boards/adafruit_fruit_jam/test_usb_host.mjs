// The Fruit Jam's USB host as its firmware builds it: the port started at boot on TinyUSB's root port 1 (bus 1), with
// isochronous IN in records (PIO_USB_HOST_ISOCHRONOUS), usb_host_audio and usb_host_bulk; the devices of the board's
// usb option (js/devices/usb_devices.mjs).  A keyboard and a mouse (the default): held keys as a boot keyboard reports
// them, into the REPL's input (the keyboard workflow, its key repeat) and to a program reading them with usb.core; the
// mouse through adafruit_usb_host_mouse, painting in the mouse_paint demo.  A microphone:
// usb_host_audio.USBIn recording its tone at 16 and 48 kHz, overflow, one stream at a time, the stream stopped at the
// program's end; settings.toml's CIRCUITPY_USB_HOST_ISO_BUFFER_SIZE (the isochronous ring a plain read then gets
// records from).  A bulk-streaming device: usb_host_bulk.InStream's rate and order, lost packets with a full ring, a
// STALL ending the stream (its bytes still read), the endpoint busy while it runs, one stream per endpoint.
//   node sim_tests/boards/adafruit_fruit_jam/test_usb_host.mjs   (from ports/wasm, the Fruit Jam built)
import path from 'node:path';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../../tmpdir.mjs';
import { Simulator } from '../../../mcp/simulator.mjs';
import { hidOf } from '../../../js/devices/usb_devices.mjs';
import { dviPixelOf } from '../../../js/devices/dvi_monitor.mjs';

let failed = 0;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok || !detail ? '' : `\n     ${detail}`}`); if (!ok) failed++; };

const demo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'boards', 'adafruit_fruit_jam', 'demos', 'mouse_paint');

async function boot(usb, settings = null) {
    const drive = await tempDir('fruit-jam-usb-');
    if (settings) writeFileSync(path.join(drive, 'settings.toml'), settings);
    cpSync(path.join(demo, 'lib'), path.join(drive, 'lib'), { recursive: true });
    const sim = new Simulator({ board: 'adafruit_fruit_jam', drive, boardOptions: { usb } });
    await sim.start();
    sim.run = async (lines, { during = null, timeoutMs = 30000 } = {}) => {
        await sim.writeDriveFile('t.py', lines.join('\n'));
        sim.readConsole();
        sim.runFile('/t.py');
        if (during) await during();
        await sim.waitFor({ timeoutMs, minMs: 50, until: () => sim.state().phase !== 'code' });
        return sim.readConsole();
    };
    sim.pause = (ms) => sim.waitFor({ timeoutMs: ms, minMs: ms });
    return sim;
}

// ── The default: a keyboard and a mouse ──
let sim = await boot(undefined);
let out = await sim.run([
    'import usb.core',
    'for d in usb.core.find(find_all=True):',
    '    print("device", hex(d.idVendor), hex(d.idProduct), d.bus, d.speed, d.product)',
]);
check(/device 0x239a 0x8100 1 2 USB Keyboard/.test(out) && /device 0x239a 0x8103 1 2 USB Mouse/.test(out) && (out.match(/device /g) || []).length === 2,
    'the default usb option: a keyboard and a mouse on the host port the board starts at boot, bus 1 (TinyUSB\'s root port 1, as the RP2\'s), full speed', out);

const kb = sim.devices.keyboard;
const key = async (code, ms = 40) => {
    const h = hidOf(code);
    kb.down(h.key || 0, h.modifier || 0);
    await sim.pause(ms);
    kb.up(h.key || 0, h.modifier || 0);
    await sim.pause(30);
};
out = await sim.run(['print("ready")', 's = input()', 'print("got", repr(s))'], {
    during: async () => {
        await sim.waitFor({ timeoutMs: 5000, pattern: /ready/ });
        kb.down(0, hidOf('ShiftLeft').modifier);
        await key('KeyH');
        kb.up(0, hidOf('ShiftLeft').modifier);
        await key('KeyI');
        kb.down(0, hidOf('ShiftRight').modifier);
        await key('Digit1');
        kb.up(0, hidOf('ShiftRight').modifier);
        await key('Enter');
    },
});
check(/got 'Hi!'/.test(out), 'held keys (each key\'s place, as the page sends them: Shift held over H, then I, Shift+1, Enter) typed into input() through the keyboard workflow', out);
out = await sim.run(['print("ready")', 's = input()', 'print("got", len(s), s.count("a") == len(s))'], {
    during: async () => {
        await sim.waitFor({ timeoutMs: 5000, pattern: /ready/ });
        await key('KeyA', 900);
        await key('Enter');
    },
});
let m = /got (\d+) True/.exec(out);
check(m && Number(m[1]) >= 4 && Number(m[1]) <= 14, `a key held for 0.9 s repeats, as the keyboard workflow repeats it (after 500 ms, 20 a second): ${m?.[1]} a's`, out);

// A game's way: the reports themselves, through usb.core (held arrows, as a keyboard reports keys held together), read
// as a game loop reads them: a short timeout, then the frame's sleep (in which the host's keys arrive on every host;
// without JSPI, not while a read waits in C).
out = await sim.run([
    'import array, time, usb.core',
    'k = usb.core.find(idVendor=0x239a, idProduct=0x8100)',
    'k.set_configuration()',
    'if k.is_kernel_driver_active(0):',
    '    k.detach_kernel_driver(0)',
    'buf = array.array("B", [0] * 8)',
    'print("ready")',
    'got = []',
    'end = time.monotonic() + 5',
    'while len(got) < 4 and time.monotonic() < end:',
    '    try:',
    '        n = k.read(0x81, buf, timeout=5)',
    '        got.append(list(buf[:n]))',
    '    except usb.core.USBTimeoutError:',
    '        time.sleep(0.01)',
    'print("reports", got)',
    'k.attach_kernel_driver(0)',            // (the keyboard back to the console: it stays detached otherwise, as on the board)
], {
    during: async () => {
        await sim.waitFor({ timeoutMs: 5000, pattern: /ready/ });
        kb.down(hidOf('ArrowUp').key);
        await sim.pause(60);
        kb.down(hidOf('ArrowLeft').key);
        await sim.pause(60);
        kb.up(hidOf('ArrowUp').key);
        await sim.pause(60);
        kb.releaseAll();
    },
});
check(/reports \[\[0, 0, 82, 0, 0, 0, 0, 0\], \[0, 0, 82, 80, 0, 0, 0, 0\], \[0, 0, 80, 0, 0, 0, 0, 0\], \[0, 0, 0, 0, 0, 0, 0, 0\]\]/.test(out),
    'held arrows read with usb.core as boot-keyboard reports of every key held (Up; Up and Left; Left; none)', out);
out = await sim.run([
    'import usb.core, usb_host_bulk',
    'k = usb.core.find(idVendor=0x239a, idProduct=0x8100)',
    'k.set_configuration()',
    'try:',
    '    usb_host_bulk.InStream(k, 0x81)',
    'except usb.core.USBError as e:',
    '    print("refused:", e)',
]);
check(/refused: Invalid endpoint/.test(out), 'usb_host_bulk.InStream refuses an endpoint that isn\'t bulk (the keyboard\'s interrupt endpoint), as Pico-PIO-USB\'s stream does', out);

// The mouse_paint demo: adafruit_usb_host_mouse finds the boot mouse (and passes over the keyboard), its cursor on a
// 320x240 display made the board's with supervisor.runtime.display; the left button held paints a line as the mouse
// moves, a key on the keyboard picks the colour.
const mouse = sim.devices.mouse;
await sim.writeDriveFile('code_paint.py', readFileSync(path.join(demo, 'code.py'), 'utf8'));
sim.readConsole();
sim.runFile('/code_paint.py');
await sim.waitFor({ timeoutMs: 20000, pattern: /mouse_paint:|Error/ });
out = sim.readConsole();
await key('Digit5');
mouse.press('left');
await sim.pause(100);
for (let i = 0; i < 10; i++) { mouse.move(5, 0); await sim.pause(30); }
mouse.release('left');
await sim.pause(300);
const dvi = sim.devices.dvi, mode = dvi.mode, view = new DataView(dvi.frame.buffer, dvi.frame.byteOffset, dvi.frame.byteLength);
const px = (x, y) => dviPixelOf(view, mode.stride, mode.depth, x, y).join(',');
out += sim.readConsole();
check(/was not a boot mouse/.test(out) && /mouse interface: 0 endpoint_address: 0x81/.test(out) && mode.width === 320 && /colour 5/.test(out)
    && px(170, 120) === px(195, 120) && px(195, 120) !== px(100, 60) && mouse.reports >= 10,
    `the mouse_paint demo: adafruit_usb_host_mouse finds the boot mouse; held left and moved right 50 counts from the cursor's start (160, 120), a line in colour 5 (${px(195, 120)}; the background ${px(100, 60)}), ${mouse.reports} reports`, out);
sim.interrupt();
await sim.waitFor({ timeoutMs: 5000, until: () => sim.state().phase !== 'code' });
sim.close();

// ── A microphone: usb_host_audio ──
sim = await boot('keyboard_mic');
const mic = sim.devices.usbMicrophone;
const micSetup = (rate) => [
    'import array, time, usb.core, usb_host_audio',
    'm = usb.core.find(idVendor=0x239a, idProduct=0x8101)',
    'm.set_configuration()',
    'm.ctrl_transfer(0x01, 11, 1, 1, None)',
    `m.ctrl_transfer(0x22, 0x01, 0x0100, 0x81, (${rate}).to_bytes(3, "little"))`,
];
const tone = (rate, count) => [
    `samples = array.array("h", [0] * ${count})`,
    't = time.monotonic()',
    `with usb_host_audio.USBIn(m, 0x81, sample_rate=${rate}, max_packet_size=96) as u:`,
    '    print("streaming", u.streaming, u.sample_rate, u.bits_per_sample, u.channel_count)',
    '    n = u.record(samples, len(samples))',
    '    print("overflow", u.overflow)',
    'took = time.monotonic() - t',
    'z = sum(1 for i in range(1, n) if samples[i - 1] < 0 <= samples[i])',
    `print("recorded", n, "peak", max(abs(s) for s in samples), "hz", round(z * ${rate} / n), "took", round(took, 2))`,
];
out = await sim.run([...micSetup(16000), ...tone(16000, 8000)]);
m = /recorded (\d+) peak (\d+) hz (\d+) took ([\d.]+)/.exec(out);
check(/streaming True 16000 16 1/.test(out) && /overflow False/.test(out) && m && m[1] === '8000' && Math.abs(m[2] - 16384) < 200
    && Math.abs(m[3] - 440) <= 4 && Math.abs(m[4] - 0.5) < 0.15 && mic.altSetting === 0,
    `usb_host_audio.USBIn at 16 kHz: 8000 samples of the microphone's 440 Hz tone in about half a second (${m?.[3]} Hz, peak ${m?.[2]}, ${m?.[4]} s), no overflow; leaving the with block selects alternate setting 0 (${mic.altSetting})`, out);
out = await sim.run([...micSetup(48000), ...tone(48000, 24000)]);
m = /recorded (\d+) peak (\d+) hz (\d+)/.exec(out);
check(mic.rate === 48000 && m && m[1] === '24000' && Math.abs(m[3] - 440) <= 4,
    `at 48 kHz (SET_CUR of the endpoint's sampling frequency): ${m?.[1]} samples, ${m?.[3]} Hz`, out);
out = await sim.run([...micSetup(16000),
    'u = usb_host_audio.USBIn(m, 0x81, sample_rate=16000, max_packet_size=96)',
    'time.sleep(1)',
    'print("overflow", u.overflow)',
    'samples = array.array("h", [0] * 1600)',
    'print("then", u.record(samples, 1600))',
    'try:',
    '    usb_host_audio.USBIn(m, 0x81, sample_rate=16000)',
    'except RuntimeError as e:',
    '    print("second:", e)',
    'print("left streaming", u.streaming)',
]);
check(/overflow True/.test(out) && /then 1600/.test(out) && /second: USBIn in use/.test(out),
    'unread for a second, the buffer overflows (overflow), and recording goes on; a second USBIn while one streams: "USBIn in use"', out);
check(!mic.streaming, `a stream the program left running stops at its end (usb_host_audio_reset, as main.c's): alternate setting ${mic.altSetting}`);
// A plain read of the isochronous endpoint: with no ring, one packet; with settings.toml's ring, records.
const plainRead = [...micSetup(16000),
    'buf = bytearray(256)',
    'n = m.read(0x81, buf, timeout=200)',
    'print("read", n, buf[0] | buf[1] << 8)',
    'm.ctrl_transfer(0x01, 11, 0, 1, None)',
];
out = await sim.run(plainRead);
check(/read 32 /.test(out), 'with no ring (no CIRCUITPY_USB_HOST_ISO_BUFFER_SIZE), a read of the isochronous endpoint gets one packet: 16 samples, 32 bytes', out);
sim.close();
sim = await boot('keyboard_mic', 'CIRCUITPY_USB_HOST_ISO_BUFFER_SIZE = 3000\n');
out = await sim.run(plainRead);
m = /read (\d+) (\d+)/.exec(out);
check(m && Number(m[1]) >= 34 && Number(m[1]) % 34 === 0 && m[2] === '32',
    `with settings.toml's CIRCUITPY_USB_HOST_ISO_BUFFER_SIZE, the Port's ring from boot: a read gets whole records, each a 2-byte length (32) and a packet (${m?.[1]} bytes)`, out);
out = await sim.run([...micSetup(16000), ...tone(16000, 1600)]);
check(/recorded 1600 /.test(out), 'and USBIn still records, its own ring claimed and the settings one put back after', out);
sim.close();

// ── A bulk-streaming device: usb_host_bulk ──
sim = await boot('keyboard_bulk');
const bulk = sim.devices.usbBulk;
const bulkSetup = [
    'import time, usb.core, usb_host_bulk',
    'b = usb.core.find(idVendor=0x239a, idProduct=0x8102)',
    'b.set_configuration()',
    'b.ctrl_transfer(0x40, 1, 1, 0, None)',
    'buf = bytearray(4096)',
    'def order(data, start):',
    '    return all(data[i] == (start + i) & 255 for i in range(0, len(data), 61))',
];
out = await sim.run([...bulkSetup,
    'got = 0',
    'ok = True',
    'with usb_host_bulk.InStream(b, 0x81) as s:',
    '    t = time.monotonic()',
    '    while time.monotonic() - t < 1:',
    '        n = s.readinto(buf)',
    '        if n:',
    '            ok = ok and order(buf[:n], got)',
    '            got += n',
    '    print("got", got, ok, s.lost_packets)',
    '    try:',
    '        usb_host_bulk.InStream(b, 0x81)',
    '    except RuntimeError as e:',
    '        print("second:", e)',
    '    try:',
    '        b.read(0x81, buf, timeout=100)',
    '    except usb.core.USBError as e:',
    '        print("read:", e)',
]);
m = /got (\d+) (True|False) (\d+)/.exec(out);
check(m && Number(m[1]) > 200000 && Number(m[1]) < 300000 && m[2] === 'True' && m[3] === '0',
    `usb_host_bulk.InStream: the device's 256 kB/s for a second, in order, nothing lost (${m?.[1]} bytes)`, out);
check(/second: Already running/.test(out) && /read: endpoint in use/.test(out), 'one stream per endpoint ("Already running"), and a plain read of it refused while it runs ("endpoint in use")', out);
out = await sim.run([...bulkSetup,
    's = usb_host_bulk.InStream(b, 0x81, buffer_size=4096)',
    'time.sleep(0.5)',
    'w = s.in_waiting',
    'n = s.readinto(buf)',
    'print("full", w, n, order(buf[:n], buf[0]), s.lost_packets)',
    's.deinit()',
    'print("after deinit", s.lost_packets)',
]);
m = /full (\d+) (\d+) True (\d+)/.exec(out);
check(m && m[1] === '4096' && m[2] === '4096' && Number(m[3]) > 1000 && new RegExp(`after deinit ${m[3]}`).test(out),
    `unread for half a second, a 4096-byte ring fills: the packets that didn't fit dropped and counted (lost_packets ${m?.[3]}, kept after deinit), the bytes kept in order`, out);
bulk.halted = false;
out = await sim.run([...bulkSetup,
    'with usb_host_bulk.InStream(b, 0x81) as s:',
    '    print("streaming")',
    '    time.sleep(0.5)',
    '    w = s.in_waiting',
    '    total = 0',
    '    while True:',
    '        n = s.readinto(buf)',
    '        if n == 0:',
    '            break',
    '        if n:',
    '            total += n',
    '    print("ended", w > 0, total >= w, s.read())',
    'b.ctrl_transfer(0x02, 1, 0, 0x81, None)',
    'with usb_host_bulk.InStream(b, 0x81) as s:',
    '    time.sleep(0.1)',
    '    print("again", s.in_waiting > 0)',
], { during: async () => { await sim.waitFor({ timeoutMs: 5000, pattern: /streaming/ }); await sim.pause(200); bulk.halt(); } });
check(/ended True True b''/.test(out) && /again True/.test(out),
    'a STALL ends the stream: what it captured before still read, then readinto 0 and read() b""; CLEAR_FEATURE(ENDPOINT_HALT), and a new stream runs', out);
sim.close();

console.log(failed ? `== ${failed} failed` : '== all passed');
process.exit(failed ? 1 : 0);
