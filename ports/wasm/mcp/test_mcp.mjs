// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// mcp/test_mcp.mjs — talks to server.mjs over stdio the way an MCP client
// (Claude Code, Claude Desktop) does, and checks each tool on the simulated
// MagTag, including the dishwasher guide's wake-on-flip driven only through
// MCP.  Run from ports/wasm/mcp after building the MagTag:  node test_mcp.mjs

import { tempDir } from '../sim_tests/tmpdir.mjs';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { Client } from '@modelcontextprotocol/client';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodePng } from '../sim_tests/browser/png.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// The protocol eras the server serves (MCP SDK v2's serveStdio and HTTP handler): 2026-07-28's, pinned (no fallback:
// a server that can't is a failure), and 2025's (the client's 'legacy' handshake, as Claude's apps of that era).
const ERAS = [['2026-07-28', { mode: { pin: '2026-07-28' } }], ['2025 (legacy)', { mode: 'legacy' }]];
const client = new Client({ name: 'circuitpython-wasm-test', version: '0.1.0' }, { versionNegotiation: ERAS[0][1] });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(here, 'server.mjs')], stderr: 'ignore' }));

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
check(client.getNegotiatedProtocolVersion() === '2026-07-28', `the main client on the 2026-07-28 protocol (negotiated ${client.getNegotiatedProtocolVersion()})`);
async function call(name, args = {}) {
    const r = await client.callTool({ name, arguments: args });
    const t = r.content.find((c) => c.type === 'text')?.text;
    let json = null;
    try { json = JSON.parse(t); } catch { /* plain text */ }
    return { r, text: t, json, error: Boolean(r.isError), image: r.content.find((c) => c.type === 'image') };
}

const tools = (await client.listTools()).tools.map((t) => t.name).sort();
console.log('tools:', tools.join(', '));
// Two buttons together, and the screens the display tool knows.
check(tools.length >= 15, `${tools.length} tools listed`);

const b = await call('boards');
check(b.json.boards.some((x) => x.board === 'adafruit_magtag_2.9_grayscale' && x.build), 'boards: the MagTag is built');

// The dishwasher guide, driven only through MCP.
const l = await call('launch', { board: 'adafruit_magtag_2.9_grayscale', demo: 'wake_on_flip' });
check(!l.error && l.json.running_code_py, `launch: wake_on_flip running on ${l.json.drive}`);
const w1 = await call('wait', { until: 'deep_sleep', timeout_ms: 15000 });
check(w1.json.met && w1.json.state.deepSleep === 'GPIO9 high', `wait: deep sleep until ${w1.json.state.deepSleep}`);
const d1 = await call('display', { scale: 1 });
check(d1.image && d1.image.mimeType === 'image/png' && JSON.parse(d1.r.content[1].text).refreshes === 1, 'display: a PNG after 1 refresh');
const p1 = await call('pose', { orientation: 'upside_down' });
check(p1.json.orientation === 'upside_down' && p1.json.accelerometer_ms2[1] < -9, `pose: upside down, y ${p1.json.accelerometer_ms2[1]} m/s²`);
await call('wait', { until: 'refreshes', refreshes: 2, timeout_ms: 15000 });
const w2 = await call('wait', { until: 'deep_sleep', timeout_ms: 15000 });
const st = await call('state');
check(w2.json.met && st.json.devices.display.refreshes === 2, 'flip through MCP wakes the board: 2 refreshes, asleep again');
const p2 = await call('pose', { reset: true, rotate: { x: -30 } });
check(p2.json.angles.pitch === -30 && p2.json.orientation === 'upright', `pose: rotate pitch -30 -> ${JSON.stringify(p2.json.angles)}`);
const mv = await call('pose', { move_to: { x: 5 } });
check(Math.abs(mv.json.position_cm[0] - 5) < 1e-6, 'pose: move_to keeps the board where it was moved');

// The MagTag's eFuse key blocks: blank on a new chip (set_hardware_key with no key lists them).
const ek = await call('set_hardware_key', {});
check(!ek.error && ek.json.blocks.length === 6 && ek.json.blocks.every((b) => b.purpose === 'unused'), 'set_hardware_key: the six eFuse key blocks listed, blank');

// Files, stop, exec, buttons, sensors, pins.
const stop = await call('stop');
check(stop.json.state.phase !== 'code' && !stop.json.state.deepSleep, 'stop: cancels the deep sleep');
const files = await call('list_files');
check(files.json.includes('code.py') && files.json.includes('images/'), `list_files: ${files.json.join(' ')}`);
const code = await call('read_file', { path: 'code.py' });
check(code.text.includes('adafruit_lis3dh'), 'read_file: code.py');
const ex = await call('exec', { code: 'import board, microcontroller\nprint(board.board_id, microcontroller.cpu.reset_reason)' });
check(ex.json.finished && /adafruit_magtag_2.9_grayscale microcontroller.ResetReason/.test(ex.json.output), `exec: ${ex.json.output.trim()}`);
await call('write_file', { path: 'code.py', content: [
    'import time, board, keypad, analogio',
    'keys = keypad.Keys((board.BUTTON_A, board.BUTTON_B), value_when_pressed=False, pull=True)',
    'light = analogio.AnalogIn(board.LIGHT)',
    'while True:',
    '    e = keys.events.get()',
    '    if e and e.pressed:',
    '        print("pressed", "AB"[e.key_number], "light", round(light.value / 65535, 1))',
    '    time.sleep(0.01)',
].join('\n'), restart: true });
await call('sensor', { name: 'light', value: 0.8 });
await call('button', { name: 'B' });
const c = await call('console', { wait_ms: 3000, pattern: 'pressed B' });
const t0 = Date.now();
const chord = await call('button', { name: 'A+C', action: 'press' });
check(chord.json?.A === 'pressed' && chord.json?.C === 'pressed', 'button A+C: two buttons pressed together');
await call('button', { name: 'A+C', action: 'release' });
const held = await call('button', { name: 'A', action: 'hold', ms: 600 });
check(Date.now() - t0 >= 600 && held.json.A === 'released', `button hold 600 ms: returned after ${Date.now() - t0} ms, released`);
check(/pressed B light 0.8/.test(c.text), `button + sensor + console: ${c.text.trim().split('\n').pop()}`);
const pins = await call('pins');
check(pins.json.pins.some((p) => p.signal === 'INT1' && p.gpio === 9), 'pins: INT1 on GPIO9');
await call('stop');
const repl = await call('repl', { line: '1 + 2' });
check(/\n3\n/.test(repl.text), `repl: 1 + 2 -> ${JSON.stringify(repl.text.trim().split('\n').slice(-2))}`);
const before = (await call('state')).json.devices.display.refreshes;
const pc = await call('power_cycle', { run: false });
check(!pc.error && pc.json.state.phase !== 'code', 'power_cycle');
const d2 = await call('display', { scale: 1 });
check(!d2.error && before >= 2 && JSON.parse(d2.r.content[1].text).refreshes === before, `the e-paper keeps its image through a power cycle (${before} refreshes)`);
// The original MagTag's IL0373 panel.
// Another board's demo, with its library put on the drive (the Galactic Unicorn's rainbow
// needs lib/galactic_unicorn.py); a demo the board doesn't have says which ones it has.
{
    const gu = await call('launch', { name: 'gu', board: 'pimoroni_galactic_unicorn', demo: 'rainbow' });
    await new Promise((r) => setTimeout(r, 1500));
    const guState = await call('state', { target: 'gu' });
    const guShot = await client.callTool({ name: 'display', arguments: { target: 'gu', scale: 1 } });
    const lit = (() => { const img = guShot.content?.find((c) => c.type === 'image'); return img ? img.data.length : 0; })();
    const noDemo = await call('launch', { name: 'gu2', board: 'pimoroni_galactic_unicorn', demo: 'wake_on_flip' });
    const listed = await call('boards');
    check(gu.json?.demo_files?.includes('code.py') && gu.json?.libraries_installed?.includes('lib/galactic_unicorn.py')
        && guState.json?.running && lit > 0 && /no demo wake_on_flip for pimoroni_galactic_unicorn \(its demos: .*rainbow/.test(noDemo.text)
        && listed.json?.boards?.find((b) => b.board === 'pimoroni_galactic_unicorn')?.demos?.includes('rainbow'),
        `launch with another board's demo: the Galactic Unicorn's rainbow (${gu.json?.demo_files}), lib/galactic_unicorn.py installed, running; an unknown demo names the board's demos; boards lists them`);
    await call('close', { name: 'gu' });
}
// pixels (the matrix as [r, g, b, l]), volume (a tone's level, the speaker volume), and the drive
// as on a board: boot.py's remount gives it to code (write_file and remove_file refused), and
// power_cycle's hold keeps a button down while boot.py looks at it.
{
    const code = 'import galactic_unicorn, time\ngu = galactic_unicorn.unicorn(brightness=1.0)\nfor x in range(53):\n    gu.set_pixel(x, 5, 255, 0, 0)\ngu.set_pixel(0, 0, 255, 255, 255)\ngu.play_tone(440)\nwhile True:\n    time.sleep(0.1)\n';
    const boot = 'import board, digitalio, storage\na = digitalio.DigitalInOut(board.SW_A)\na.switch_to_input(pull=digitalio.Pull.UP)\nif a.value:\n    storage.remount("/", readonly=False)\n';
    await call('launch', { name: 'px', board: 'pimoroni_galactic_unicorn', code });
    await new Promise((r) => setTimeout(r, 1500));
    const px = await call('pixels', { target: 'px' });
    const region = await call('pixels', { target: 'px', x: 10, y: 5, w: 3, h: 1 });
    const bad = await call('pixels', { target: 'px', which: 'nope' });
    const v1 = await call('volume', { target: 'px' });
    const v2 = await call('volume', { target: 'px', set: 50 });
    const rows = px.json?.rows;
    const tone = v1.json?.playing?.[0];
    check(rows?.length === 11 && rows[0].length === 53 && rows[0][0].every((v) => v >= 250) && rows[5][20][0] > 200 && rows[5][20][1] === 0
        && rows[5][20][3] > 0 && rows[5][20][3] < 80 && region.json?.rows?.length === 1 && region.json.rows[0].length === 3 && /no screen named nope/.test(bad.text)
        && tone?.frequency === 440 && Math.abs(tone.level_percent - 36.6) < 1 && v2.json?.speaker_volume === 50 && Math.abs(v2.json.playing[0].heard_percent - 18.3) < 1,
        `pixels: 11 rows of 53 [r, g, b, l] (white ${rows?.[0]?.[0]}, red ${rows?.[5]?.[20]}), a region, an unknown screen; volume: a 440 Hz tone at ${tone?.level_percent}% of full scale, heard at ${v2.json?.playing?.[0]?.heard_percent}% with the speaker at 50`);
    await call('write_file', { target: 'px', path: 'boot.py', content: boot });
    const pc1 = await call('power_cycle', { target: 'px' });
    const refused = await call('write_file', { target: 'px', path: 'x.txt', content: 'x' });
    const refusedRm = await call('remove_file', { target: 'px', path: 'code.py' });
    const pc2 = await call('power_cycle', { target: 'px', hold: ['A'] });
    const allowed = await call('write_file', { target: 'px', path: 'x.txt', content: 'x' });
    const removed = await call('remove_file', { target: 'px', path: 'x.txt' });
    check(pc1.json?.code_has_drive === true && refused.error && /read-only to the computer/.test(refused.text) && refusedRm.error
        && pc2.json?.code_has_drive === false && !allowed.error && removed.json?.removed === 'x.txt',
        'the drive as on a board: boot.py remounts it for code, so write_file and remove_file are refused; power_cycle holding A (boot.py looks at it) leaves it to the computer');
    await call('close', { name: 'px' });
}
// settle_ms: a button tap returns after the program has reacted, so pixels straight after it
// sees the new screen (a program that lights one more LED on row 0 for each press of A).
{
    const code = 'import galactic_unicorn, keypad, board, time\ngu = galactic_unicorn.unicorn(brightness=1.0)\nkeys = keypad.Keys((board.SW_A,), value_when_pressed=False, pull=True)\nn = 0\nwhile True:\n    e = keys.events.get()\n    if e and e.pressed:\n        n += 1\n        for x in range(n):\n            gu.set_pixel(x, 0, 255, 255, 255)\n    time.sleep(0.01)\n';
    await call('launch', { name: 'st', board: 'pimoroni_galactic_unicorn', code });
    await new Promise((r) => setTimeout(r, 1200));
    const lit = async () => (await call('pixels', { target: 'st', y: 0, h: 1 })).json.rows[0].filter((p) => p[3] > 100).length;
    const counts = [];
    for (let i = 0; i < 3; i++) { await call('button', { target: 'st', name: 'A' }); counts.push(await lit()); }
    check(counts.join() === '1,2,3', `button's settle_ms: pixels straight after each tap of A sees it (${counts.join(', ')} LEDs lit)`);
    await call('close', { name: 'st' });
}
// shared_drive: code and the computer both may write CIRCUITPY (not like a board): code writes
// without a boot.py, remount from code.py is accepted, write_file still works after it, and a
// power cycle keeps the choice.
{
    const code = 'import os, storage\nprint("readonly", storage.getmount("/").readonly)\nwith open("/s.txt", "w") as f:\n    f.write("shared")\nstorage.remount("/", readonly=False)\nprint("wrote", open("/s.txt").read(), "and remounted from code.py")\n';
    const sh = await call('launch', { name: 'sh', board: 'generic', code, shared_drive: true });
    const more = await call('console', { target: 'sh', wait_ms: 1500, pattern: 'remounted' });
    const out = { text: sh.text + more.text };                // launch's result carries the console so far
    const w = await call('write_file', { target: 'sh', path: 'x.txt', content: 'x' });
    const pc = await call('power_cycle', { target: 'sh' });
    const more2 = await call('console', { target: 'sh', wait_ms: 1500, pattern: 'remounted' });
    const out2 = { text: pc.text + more2.text };
    check(/on: code and this server/.test(sh.text) && /readonly False/.test(out.text) && /wrote shared and remounted from code\.py/.test(out.text) && !w.error
        && /wrote shared/.test(out2.text),
        'shared_drive: code writes without a boot.py, remount from code.py is accepted, write_file still works, and a power cycle keeps it');
    await call('close', { name: 'sh' });
}
// The logic analyzer through MCP: start it, run a program (an I2C register read, the LED
// toggled), then trace: the summary, the decoded I2C on SDA (by its name), the LED's edges (and
// the low when the program ends: CircuitPython resets its pins).
{
    const code = 'import board, time, digitalio\ni2c = board.I2C()\nwhile not i2c.try_lock():\n    pass\nb = bytearray(1)\ni2c.writeto_then_readfrom(0x19, bytes([0x0F]), b)\ni2c.unlock()\nled = digitalio.DigitalInOut(board.LED)\nled.switch_to_output()\nfor v in (1, 0, 1):\n    led.value = v\n    time.sleep(0.02)\nprint("done", hex(b[0]))\n';
    await call('launch', { name: 'la', board: 'adafruit_magtag_2.9_grayscale', run: false });
    await call('analyzer', { target: 'la', action: 'start' });
    await call('write_file', { target: 'la', path: 'code.py', content: code });
    await call('run_file', { target: 'la', path: '/code.py' });
    await call('wait', { target: 'la', until: 'console', pattern: 'done', timeout_ms: 10000 });
    const st = await call('analyzer', { target: 'la', action: 'status' });
    const sum = await call('trace', { target: 'la', pins: ['SDA'] });
    const dec = await call('trace', { target: 'la', pins: ['SDA'], format: 'decode' });
    const led = await call('trace', { target: 'la', pins: ['LED'], format: 'edges' });
    const bad = await call('trace', { target: 'la', pins: ['NOPE'] });
    const texts = dec.json?.pins?.[0]?.spans?.map((x) => x.text).join(' ') || '';
    const ledLevels = led.json?.pins?.[0]?.edges?.map((e) => e[1]).join('') || '';
    check(st.json?.i2c_buses?.[0]?.frequency === 100000 && /SDA/.test(st.json.i2c_buses[0].sda)
        && sum.json?.lines?.some((l) => /0x19 write \[0x0F\] read \[0x33\]/.test(l)) && sum.json.pins[0].role.kind === 'i2c' && /SCL/.test(sum.json.pins[0].clock)
        && /Drawn from the I2C transactions/.test(sum.json.pins[0].notes[0]) && texts.startsWith('S 0x19 W A 0x0F A Sr 0x19 R A 0x33 N P') && /^0?1010?$/.test(ledLevels) && bad.error && /no pin named NOPE/.test(bad.text),
        `the analyzer through MCP: the I2C bus at ${st.json?.i2c_buses?.[0]?.frequency} Hz; the summary has the read; SDA decoded "${texts.slice(0, 40)}"; the LED's edges ${ledLevels}; a wrong pin name says so`);
    await call('close', { name: 'la' });
}
// Directives in code.py's comments (# logic: ...) through MCP: a probe and a filter set by the
// program, the recording started and stopped around the I2C, a mark; trace uses the program's probe
// and filter (0x42's NACK left out), filter "none" shows it; a misplaced directive warns.
{
    const code = ['# logic: ch1 = SDA', '# logic: filter = 0x19 read', 'import board', 'i2c = board.I2C()', 'while not i2c.try_lock():', '    pass', 'b = bytearray(1)',
        '# logic: start', 'i2c.writeto_then_readfrom(0x19, bytes([0x0F]), b)  # logic: mark who am i', 'try:', '    i2c.writeto(0x42, b"\\x00")', 'except OSError:', '    pass',
        'i2c.unlock()', '# logic: stop', 'while True:  # logic: mark nope', '    break', 'print("done", hex(b[0]))', ''].join('\n');
    await call('launch', { name: 'ld', board: 'adafruit_magtag_2.9_grayscale', run: false });
    await call('write_file', { target: 'ld', path: 'code.py', content: code });
    await call('run_file', { target: 'ld', path: '/code.py' });
    await call('wait', { target: 'ld', until: 'console', pattern: 'done', timeout_ms: 10000 });
    const st = await call('analyzer', { target: 'ld', action: 'status' });
    const tr = await call('trace', { target: 'ld' });
    const all = await call('trace', { target: 'ld', filter: 'none' });
    const con = await call('console', { target: 'ld', all: true });
    const lines = tr.json?.lines || [];
    check(st.json && !st.json.running && st.json.devices.some((d) => /0x19/.test(d.device)) && st.json.devices.some((d) => /0x42/.test(d.device))
        && st.json.probes[0] === 'CH1 SDA (GPIO33)' && st.json.marks[0]?.label === 'who am i' && st.json.marks[0]?.line === 9
        && tr.json.pins[0].role.kind === 'i2c' && lines.some((l) => /0x19 write \[0x0F\] read \[0x33\]/.test(l)) && lines.some((l) => /mark: who am i \(code\.py:9\)/.test(l))
        && !lines.some((l) => /0x42/.test(l)) && (all.json?.lines || []).some((l) => /0x42 NACK/.test(l))
        && /\[logic\] code\.py:16: a directive after a block's ':'/.test(con.text || ''),
        `directives through MCP: stopped by the program; devices ${st.json?.devices?.map((d) => d.device).join(', ')}; probes ${st.json?.probes}; mark "${st.json?.marks?.[0]?.label}" at line ${st.json?.marks?.[0]?.line}; trace with the program's probe and filter (${lines.length} lines, no 0x42), filter none shows it; the misplaced one warns`);
    await call('close', { name: 'ld' });
}
// A FAT build's drive as an image (skipped if build-standard-sdk34 isn't built):
// a program writes a file, the drive tool saves the image; a second board launched from it has the
// file, and its folder's code.py isn't copied over it; the drive exported to a folder.
{
    const fatWasm = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'build-standard-sdk34', 'circuitpython.wasm');
    const { existsSync, readFileSync } = await import('node:fs');
    if (!existsSync(fatWasm)) console.log('SKIP the drive image (no build-standard-sdk34)');
    else {
        const img = path.join(await tempDir('mcp-img-'), 'CIRCUITPY.img');
        await call('launch', { name: 'fa', board: 'generic', wasm: fatWasm, drive_image: img, run: false });
        await call('write_file', { target: 'fa', path: 'boot.py', content: 'import storage\nstorage.remount("/", readonly=False)\n' });
        await call('write_file', { target: 'fa', path: 'code.py', content: 'with open("/log.txt", "w") as f:\n    f.write("logged")\nprint("done")\n' });
        await call('power_cycle', { target: 'fa' });     // boot.py runs (and gives code the drive)
        await call('run_file', { target: 'fa', path: '/code.py' });
        await call('wait', { target: 'fa', until: 'console', pattern: 'done|Error', timeout_ms: 10000 });
        const saved = await call('drive', { target: 'fa', action: 'save_image' });
        await call('close', { name: 'fa' });
        await call('launch', { name: 'fb', board: 'generic', wasm: fatWasm, drive_image: img, run: false });
        const log = await call('read_file', { target: 'fb', path: 'log.txt' });
        const out = await tempDir('mcp-out-');
        const ex = await call('drive', { target: 'fb', action: 'export', path: out });
        check(saved.json?.bytes > 0 && log.text === 'logged' && ex.json?.files?.includes('/log.txt') && readFileSync(path.join(out, 'log.txt'), 'utf8') === 'logged',
            `a FAT build's drive image through MCP: saved (${saved.json?.bytes} bytes), the next board's /log.txt "${log.text}", exported (${ex.json?.files?.length} files)`);
        await call('close', { name: 'fb' });
    }
}
// The Fruit Jam's microSD card through MCP: a file put on it while it's out (write_file at /.sdcard/..., kept off
// CIRCUITPY), sd_card puts it in (CircuitPython mounts it at /sd), takes it out.
{
    const { existsSync } = await import('node:fs');
    const fjWasm = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'build-adafruit_fruit_jam-browser', 'circuitpython.wasm');
    if (!existsSync(fjWasm)) console.log('SKIP the Fruit Jam\'s microSD card (no build-adafruit_fruit_jam-browser)');
    else {
        await call('launch', { name: 'fj', board: 'adafruit_fruit_jam', run: false });
        await call('write_file', { target: 'fj', path: '.sdcard/notes.txt', content: 'put on at the computer' });
        const listSd = 'import os\nprint(sorted(os.listdir("/sd")), ".sdcard" in os.listdir("/"))';
        const out1 = await call('exec', { target: 'fj', code: listSd });
        const put = await call('sd_card', { target: 'fj', in_slot: true });
        const in1 = await call('exec', { target: 'fj', code: listSd });
        const back = await call('read_file', { target: 'fj', path: '.sdcard/notes.txt' });
        await call('sd_card', { target: 'fj', in_slot: false });
        const out2 = await call('exec', { target: 'fj', code: listSd });
        check(/\['placeholder\.txt'\] False/.test(out1.json?.output) && put.json?.sd_card === 'in the slot' && /\['notes\.txt'\] False/.test(in1.json?.output)
            && back.text === 'put on at the computer' && /\['placeholder\.txt'\] False/.test(out2.json?.output),
            `the Fruit Jam's microSD card: out ${out1.json?.output?.trim()}; sd_card in: ${in1.json?.output?.trim()}; out again: ${out2.json?.output?.trim()}`);
        // Its USB keyboard and mouse: text typed into input(); the mouse's reports read by a program.
        await call('write_file', { target: 'fj', path: 'usb_t.py', content: 'import array, time, usb.core\nprint("typed", repr(input()))\n'
            + 'm = usb.core.find(idVendor=0x239a, idProduct=0x8103)\nm.set_configuration()\nb = array.array("b", [0] * 4)\nprint("mouse ready")\n'
            + 'got = []\nt = time.monotonic()\nwhile len(got) < 2 and time.monotonic() - t < 5:\n    try:\n        got.append(list(b[:m.read(0x81, b, timeout=10)]))\n'
            + '    except usb.core.USBTimeoutError:\n        time.sleep(0.01)\nprint("mouse", got)\n' });
        await call('run_file', { target: 'fj', path: '/usb_t.py', wait_ms: 500 });
        const typed = await call('usb', { target: 'fj', type: 'jam 42\n' });
        await new Promise((r) => setTimeout(r, 800));
        await call('usb', { target: 'fj', move: [5, -3] });
        await new Promise((r) => setTimeout(r, 100));
        const clicked = await call('usb', { target: 'fj', click: 'left', ms: 50, settle_ms: 500 });
        const usbOut = await call('console', { target: 'fj' });
        const con = usbOut.json?.output ?? usbOut.text ?? '';
        check(/typed 'jam 42'/.test(con) && /mouse \[\[0, 5, -3, 0\], \[1, 0, 0, 0\]\]/.test(con) && clicked.json?.clicked === 'left',
            `the Fruit Jam's USB keyboard and mouse through usb: ${typed.json?.typed ? 'typed' : 'not typed'}; the console: ${(con.match(/typed .*|mouse \[.*/g) || []).join(' | ')}`);
        await call('close', { name: 'fj' });
    }
}
// standins: a program that opens a bitmap the drive hasn't gets a placeholder the display's size,
// and the launch lists it.
{
    const r = await call('launch', { name: 'si', board: 'adafruit_magtag_2.9_grayscale', standins: true,
        code: 'import displayio\nb = displayio.OnDiskBitmap("/images/not_here.bmp")\nprint("stand-in", b.width, b.height)\n' });
    const out = await call('console', { target: 'si', wait_ms: 10000, pattern: 'stand-in \\d|Error', all: true });
    const text = JSON.stringify(out.json ?? out.text ?? '');
    check(r.json?.standins_made?.includes('/images/not_here.bmp') && /stand-in 296 128/.test(text),
        `standins: ${JSON.stringify(r.json?.standins_made)} made, and the program loaded it: "${(text.match(/stand-in \d+ \d+/) || [''])[0]}"`);
    await call('close', { name: 'si' });
}
const il = await call('launch', { board: 'adafruit_magtag_2.9_grayscale', demo: 'wake_on_button', panel: 'il0373' });
await call('wait', { until: 'deep_sleep', timeout_ms: 15000 });
const ils = await call('state');
check(il.json.panel === 'IL0373' && ils.json.devices.display.refreshes === 1 && /IL0373/.test(ils.json.devices.display.detected),
    `launch panel=il0373: ${ils.json.devices.display.kind}, ${ils.json.devices.display.refreshes} refresh`);
const ck = await call('launch', { board: 'adafruit_magtag_2.9_grayscale', clock: 'host', run: false });
const yr = await call('exec', { code: 'import time\nprint(time.localtime().tm_year)' });
check(!ck.error && Number(yr.json.output.trim()) === new Date().getFullYear(), `launch clock=host: year ${yr.json.output.trim()}`);
// The Circuit Playground Express, through its frozen library.
const cpx = await call('launch', { board: 'circuitplayground_express', run: false });
check(!cpx.error, `launch circuitplayground_express: ${cpx.error ? cpx.text : 'ok'}`);
// A rotary encoder wired to A2/A3, turned through MCP.
await call('attach', { part: 'rotary_encoder', pins: ['A2', 'A3'] });
await call('write_file', { path: 'code.py', content: 'import time, board, rotaryio\nenc = rotaryio.IncrementalEncoder(board.A2, board.A3)\nlast = None\nwhile True:\n    if enc.position != last:\n        last = enc.position\n        print("position", last)\n    time.sleep(0.005)\n' });
await call('run_file', { wait_ms: 300 });
await call('encoder', { turn: 4 });
const encOut = await call('console', { wait_ms: 3000, pattern: 'position 4' });
check(/position 4/.test(encOut.text), `attach + encoder: turned 4 detents -> ${encOut.text.trim().split('\n').pop()}`);
await call('stop');
// IR: the remote's Play/Pause, received and decoded by the program.
await call('write_file', { path: 'code.py', content: 'import time, board, pulseio\np = pulseio.PulseIn(board.IR_RX, maxlen=120, idle_state=True)\nwhile len(p) < 67:\n    time.sleep(0.01)\nbits = [1 if p[i] > 1100 else 0 for i in range(3, 67, 2)]\nprint("code", [int("".join(str(b) for b in bits[k*8:k*8+8]), 2) for k in range(4)])\n' });
await call('run_file', { wait_ms: 300 });
await call('ir', { button: 'Play/Pause' });
const irOut = await call('console', { wait_ms: 3000, pattern: 'code' });
check(/code \[255, 2, 127, 128\]/.test(irOut.text), `ir: Play/Pause reaches the program as ${irOut.text.trim().split('\n').pop()}`);
// A touch pad calibrates when first used (as on the board), so touch it after.
await call('write_file', { path: 'code.py', content: [
    'import time',
    'from adafruit_circuitplayground import cp',
    'cp.touch_A2',
    'print("ready")',
    'while not cp.touch_A2:',
    '    time.sleep(0.01)',
    'print(cp.switch, cp.touch_A2, round(cp.temperature), round(cp.acceleration[1], 1))',
].join('\n') });
await call('switch', { position: 'right' });
await call('sensor', { name: 'temperature', value: 31 });
await call('pose', { orientation: 'upright' });
await call('run_file', { wait_ms: 0 });
await call('console', { wait_ms: 5000, pattern: 'ready' });
await call('touch', { pad: 'A2' });
const cx = await call('console', { wait_ms: 5000, pattern: '9\\.8' });
check(/False True 31 9\.8/.test(cx.text), `CPX switch/touch/temperature/pose: ${cx.text.trim().split('\n').pop()}`);
const bad = await call('read_file', { path: '../../etc/passwd' });
check(bad.error && /outside the drive/.test(bad.text), 'files outside the drive are refused');

// The network: forbidden unless the user starts the server with it.
const off = await call('launch', { board: 'adafruit_magtag_2.9_grayscale', run: false, network: 'online' });
check(off.error && /--network=allow/.test(off.text), 'launch network=online is refused unless the user allowed it');
// More than one board: two Feather RP2040 RFM95s, named, on this server's
// shared LoRa air; target= picks the board; running, select and close.
if (process.env.CPWASM_BUNDLE_LIB) {
    const { readFile: rf } = await import('node:fs/promises');
    const rfm = await rf(path.join(process.env.CPWASM_BUNDLE_LIB, 'adafruit_rfm9x.py'), 'utf8');
    const head = 'import time, board, digitalio, adafruit_rfm9x\nrfm = adafruit_rfm9x.RFM9x(board.SPI(), digitalio.DigitalInOut(board.RFM_CS), digitalio.DigitalInOut(board.RFM_RST), 915.0)\n';
    const rx = await call('launch', { name: 'rx', board: 'adafruit_feather_rp2040_rfm', run: false });
    await call('write_file', { target: 'rx', path: 'lib/adafruit_rfm9x.py', content: rfm });
    await call('write_file', { target: 'rx', path: 'code.py', content: head + 'print("listening")\nprint("got", rfm.receive(timeout=30.0))\n' });
    await call('run_file', { target: 'rx', path: '/code.py' });
    await call('wait', { target: 'rx', until: 'console', pattern: 'listening', timeout_ms: 15000 });
    const tx = await call('launch', { name: 'tx', board: 'adafruit_feather_rp2040_rfm', run: false });
    await call('write_file', { path: 'lib/adafruit_rfm9x.py', content: rfm });
    await call('write_file', { path: 'code.py', content: head + 'rfm.send(b"over mcp")\nprint("sent")\n' });
    await call('run_file', { path: '/code.py' });
    const got = await call('wait', { target: 'rx', until: 'console', pattern: 'got', timeout_ms: 40000 });
    const running = await call('running');
    const rxConsole = await call('console', { target: 'rx' });
    const txConsole = await call('console', { target: 'tx' });
    check(!rx.error && !tx.error && running.json?.length >= 2 && running.json.find((b) => b.name === 'tx')?.selected
        && /got bytearray\(b'over mcp'\)/.test(rxConsole.text + JSON.stringify(got.json || {})),
        `two boards at once: "rx" and "tx" running (tx selected), tx's LoRa packet in rx's console (target=rx): ${(String(rxConsole.text).match(/got .*/) || ['?'])[0]}${/over mcp/.test(rxConsole.text) ? '' : ' | tx: ' + String(txConsole.text).slice(-300)}`);
    // A board with no screen says so (review finding R17: every board's build carried the generic
    // board's framebuffer and its exports, so display returned a black 480x360 picture here).
    const noScreen = await call('display', { target: 'rx' });
    check(noScreen.error && /this board has no display/.test(noScreen.text || ''), `display on a board with no screen (the Feather RP2040 RFM): ${noScreen.error ? noScreen.text : 'a picture: ' + (noScreen.text || '').slice(0, 80)}`);
    const radio = await call('radio', { target: 'rx', loss: 0, rssi: -80 });
    check(radio.json?.radio?.received === 1 && radio.json.air.rssi === -80 && radio.json.air.radios >= 2, `radio: rx received ${radio.json?.radio?.received} packet, the air's RSSI set to ${radio.json?.air?.rssi} dBm, ${radio.json?.air?.radios} radios on it`);
    await call('radio', { rssi: -60 });
    const wing = await call('attach', { target: 'tx', part: 'tft35' });
    await call('write_file', { target: 'tx', path: 'lib/adafruit_hx8357.py', content: await rf(path.join(process.env.CPWASM_BUNDLE_LIB, 'adafruit_hx8357.py'), 'utf8') });
    await call('write_file', { target: 'tx', path: 'code.py', content: 'import board, displayio, adafruit_hx8357\nfrom fourwire import FourWire\ndisplayio.release_displays()\nd = adafruit_hx8357.HX8357(FourWire(board.SPI(), command=board.D10, chip_select=board.D9), width=480, height=320)\ng = displayio.Group()\np = displayio.Palette(1)\np[0] = 0x0000FF\ng.append(displayio.TileGrid(displayio.Bitmap(480, 320, 1), pixel_shader=p))\nd.root_group = g\nd.refresh()\nprint("blue")\n' });
    await call('run_file', { target: 'tx', path: '/code.py' });
    await call('wait', { target: 'tx', until: 'console', pattern: 'blue', timeout_ms: 20000 });
    const shotW = await call('display', { target: 'tx', which: 'tft35', scale: 1 });
    const boot = await call('button', { target: 'rx', name: 'BOOT', action: 'tap' });
    check(!wing.error && shotW.image && JSON.parse(shotW.r.content[1].text).screen === 'tft35' && JSON.parse(shotW.r.content[1].text).width === 480,
        `attach tft35 on a Feather, and display which=tft35: a ${JSON.parse(shotW.r.content[1].text || '{}').width}x${JSON.parse(shotW.r.content[1].text || '{}').height} PNG`);
    check(boot.json?.BOOT === 'released' && !boot.error, 'button BOOT: the Feather\'s one button, tapped');
    const sel = await call('select', { name: 'rx' });
    const bad = await call('state', { target: 'nope' });
    const closed = await call('close', { name: 'tx' });
    check(sel.json?.selected === 'rx' && bad.error && /no running board named nope/.test(bad.text) && closed.json?.running?.includes('rx') && !closed.json.running.includes('tx'),
        'select, an unknown target refused, close');
    await call('close', { name: 'rx' });
}
// The power: on battery a MagTag really sleeps (silent, reset_reason
// DEEP_SLEEP_ALARM after); a TouchAlarm on D10 wakes it, touched through MCP.
{
    const l3 = await call('launch', { name: 'batt', board: 'adafruit_magtag_2.9_grayscale', run: false, power: 'battery' });
    await call('write_file', { target: 'batt', path: 'code.py', content: 'import alarm, board, microcontroller\nprint("boot", microcontroller.cpu.reset_reason)\nif alarm.wake_alarm is None:\n    alarm.exit_and_deep_sleep_until_alarms(alarm.touch.TouchAlarm(pin=board.D10))\nprint("woke", type(alarm.wake_alarm).__name__)\n' });
    await call('run_file', { target: 'batt', path: '/code.py' });
    const asleep = await call('wait', { target: 'batt', until: 'deep_sleep', timeout_ms: 15000 });
    await call('touch', { target: 'batt', pad: 'D10', ms: 300 });
    const woke = await call('wait', { target: 'batt', until: 'console', pattern: 'woke', timeout_ms: 15000 });
    const out = (await call('console', { target: 'batt', all: true })).text;
    check(l3.json?.power === 'battery' && /touch on GPIO10/.test(JSON.stringify(asleep.json)) && /DEEP_SLEEP_ALARM/.test(out) && /woke TouchAlarm/.test(out) && !/Pretending/.test(out),
        `power battery: a MagTag sleeps silently until D10 is touched, then reset_reason DEEP_SLEEP_ALARM (${(out.match(/boot .*/g) || []).slice(-1)[0]})`);
    await call('close', { name: 'batt' });
}
// The generic board as the page runs it (the browser build, when built): display shows its displayio framebuffer.
{
    const g = await call('launch', { name: 'fbd', board: 'generic', code: 'import board, displayio, time\ng = displayio.Group()\np = displayio.Palette(1)\np[0] = 0x00FF00\ng.append(displayio.TileGrid(displayio.Bitmap(40, 30, 1), pixel_shader=p, x=10, y=20))\nboard.DISPLAY.root_group = g\nboard.DISPLAY.refresh()\nprint("drawn")\nwhile True:\n    time.sleep(1)\n' });
    if (!/build-browser/.test(g.json?.build || '')) console.log(`SKIP the generic board's display (its browser build isn't built: ${g.json?.build})`);
    else {
        await call('wait', { target: 'fbd', until: 'console', pattern: 'drawn|Error', timeout_ms: 15000 });
        const shot = await call('display', { target: 'fbd', scale: 1 });
        const info = JSON.parse(shot.r?.content?.[1]?.text || '{}');
        const img = shot.image ? decodePng(Buffer.from(shot.image.data, 'base64')) : null;
        const inBox = img?.rgb(15, 25).join(), outside = img?.rgb(5, 5).join();
        check(!g.error && shot.image && info.screen === 'framebuffer' && info.width === 480 && info.height === 360 && info.updates > 0
            && /^0,25[0-9],0$/.test(inBox) && outside !== inBox,
            `display on the generic board: its ${info.width}x${info.height} framebuffer (${info.updates} frames), the green box at (15, 25) ${inBox}, outside it ${outside}`);
    }
    await call('close', { name: 'fbd' });
}
// input() in code.py, through send_line.
{
    await call('launch', { name: 'ask', board: 'generic', run: false });
    await call('write_file', { target: 'ask', path: 'code.py', content: 'name = input("Name? ")\nprint("Hello", name)\n' });
    await call('run_file', { target: 'ask', path: '/code.py' });
    await call('wait', { target: 'ask', until: 'console', pattern: 'Name\\? ', timeout_ms: 10000 });
    const st = await call('state', { target: 'ask' });
    const reply = await call('send_line', { target: 'ask', line: 'Grace', wait_ms: 800 });
    check(st.json?.phase === 'code' && /Grace\s*\nHello Grace/.test(reply.text), `send_line: code.py's input() waits (phase ${st.json?.phase}), then gets the line: ${JSON.stringify(reply.text.split('\n').slice(0, 2))}`);
    await call('close', { name: 'ask' });
}
// The board speed and the sleep checks: a CPX launched at "about the real
// board" runs a loop near the SAMD21's estimated speed; state shows the
// sleeps, none ending early.
{
    const l2 = await call('launch', { name: 'slow', board: 'circuitplayground_express', run: false, speed: 'board' });
    const r = await call('exec', { target: 'slow', code: 'import time\nfor d in (0.02, 0.1):\n    time.sleep(d)\nt = time.monotonic_ns()\nfor i in range(40000):\n    pass\nprint("lps", 40000 * 1000000000 // max(1, time.monotonic_ns() - t))', timeout_ms: 20000 });
    const lps = Number((String(r.text).match(/lps (\d+)/) || [])[1]);
    const st = await call('state', { target: 'slow' });
    check(l2.json?.speed?.mode === 'board' && lps > 40000 && lps < 160000 && st.json?.sleeps?.count >= 2 && st.json.sleeps.early === 0,
        `speed board: the CPX at ${lps} loops a second (target ${l2.json?.speed?.target}); sleeps ${st.json?.sleeps?.count}, early ${st.json?.sleeps?.early}`);
    await call('close', { name: 'slow' });
}
// A board launched without a drive gets a temporary folder, removed when it's closed; and the server, which exits when
// its client closes its input, removes those of the boards still running.  (Each used to stay in the temp
// directory: 52 were found there, 2026-11-28.)
{
    const t = await call('launch', { name: 'tmpdrive', board: 'raspberry_pi_pico2_w' });
    const dir = t.json?.drive, during = Boolean(dir) && existsSync(dir);
    await call('close', { name: 'tmpdrive' });
    check(during && !existsSync(dir), `a board launched without a drive: its temporary folder there while it runs, removed when it's closed (${dir})`);
}
// (A board of its own, running when the client closes: the unnamed launches above replace one another, and a
// replacement removes the folder it had, so the first one's is long gone by now.)
const stays = await call('launch', { name: 'stays', board: 'raspberry_pi_pico2_w' });
const staysDrive = stays.json?.drive, staysThere = Boolean(staysDrive) && existsSync(staysDrive);
const closing = Date.now();
await client.close();          // (the SDK closes the server's input, waits 2 s for it to exit, then sends SIGTERM)
const closeMs = Date.now() - closing;
for (let i = 0; i < 50 && existsSync(staysDrive); i++) await new Promise((r) => setTimeout(r, 100));
check(staysThere && !existsSync(staysDrive) && closeMs < 1500,
    `the client closing its input ends the server by itself (in ${closeMs} ms, before the SDK's SIGTERM at 2 s), which removes the temporary folders of boards still running (${staysDrive})`);

// A second server, started by "the user" with the network allowed for 127.0.0.1 only.
const http = await import('node:http');
const web = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end(`hello from ${req.url}`); });
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const webPort = web.address().port;
const client2 = new Client({ name: 'circuitpython-wasm-test-net', version: '0.1.0' });
await client2.connect(new StdioClientTransport({ command: process.execPath,
    args: [path.join(here, 'server.mjs'), '--network=allow', '--allow=127.0.0.1'], stderr: 'ignore' }));
const call2 = async (name, args = {}) => {
    const r = await client2.callTool({ name, arguments: args });
    const t = r.content.find((c) => c.type === 'text')?.text;
    let json = null; try { json = JSON.parse(t); } catch { /* text */ }
    return { text: t, json, error: Boolean(r.isError) };
};
await call2('launch', { board: 'adafruit_magtag_2.9_grayscale', run: false, network: 'online' });
const net = await call2('exec', { timeout_ms: 30000, code: [
    'import wifi, socketpool, adafruit_requests',
    'wifi.radio.connect("test-ap", "secret-password")',
    'print("ip", wifi.radio.ipv4_address)',
    'pool = socketpool.SocketPool(wifi.radio)',
    'requests = adafruit_requests.Session(pool)',
    `r = requests.get("http://127.0.0.1:${webPort}/magtag")`,
    'print("status", r.status_code, r.text)',
    'try:',
    '    requests.get("http://example.com/")',
    'except OSError as e:',
    '    print("example.com:", type(e).__name__, e.args)',
    'try:',
    '    requests.get("http://127.0.0.1:1/")',
    'except Exception as e:',
    '    print("closed port:", type(e).__name__, e)',
].join('\n') });
check(/status 200 hello from \/magtag/.test(net.json?.output), `network on: adafruit_requests GET through the bridge: ${(net.json?.output || net.text).trim().split('\n')[1]}`);
check(/example\.com: gaierror/.test(net.json?.output), 'a host not on the allow list is blocked (gaierror)');
check(/closed port: OSError \[Errno 111\] ECONNREFUSED/.test(net.json?.output) && net.json?.finished, 'a refused connection is an OSError (ECONNREFUSED); the program keeps running and ends');
const nlog = await call2('network');
const logText = nlog.json.log.map((l) => l.text).join('\n');
check(nlog.json.server_allows_network && /connect 127\.0\.0\.1:\d+ -> open/.test(logText) && /lookup example\.com: blocked \(not on the allow list\)/.test(logText),
    `network log: ${nlog.json.log.length} entries, connection and block recorded`);
await client2.close();

// --network=ask: the user is asked through the client (MCP elicitation).
// (On 2025's protocol the server asks by a request to the client; on 2026-07-28's, by an input_required answer the
// client fulfils through the same handler.)
for (const [era, versionNegotiation] of ERAS) for (const userSays of [true, false]) {
    const c = new Client({ name: 'circuitpython-wasm-test-ask', version: '0.1.0' }, { capabilities: { elicitation: { form: {} } }, versionNegotiation });
    let asked = '';
    // (MCP SDK v2: the method's name, not its schema.)
    c.setRequestHandler('elicitation/create', async (req) => { asked = req.params.message; return { action: 'accept', content: { allow: userSays } }; });
    await c.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(here, 'server.mjs'), '--network=ask', '--allow=127.0.0.1'], stderr: 'ignore' }));
    const r = await c.callTool({ name: 'launch', arguments: { board: 'adafruit_magtag_2.9_grayscale', run: false, network: 'online' } });
    const t = r.content.find((x) => x.type === 'text')?.text || '';
    check(/network access \(allow: 127\.0\.0\.1\)/.test(asked) && (userSays ? !r.isError : r.isError && /did not allow/.test(t)),
        `--network=ask (${era}): the user is asked, and ${userSays ? 'allowing starts the board online' : 'declining refuses the launch'}`);
    await c.close();
}
// A client that can't ask: refused, with a way out.
for (const [era, versionNegotiation] of ERAS) {
    const c = new Client({ name: 'circuitpython-wasm-test-noask', version: '0.1.0' }, { versionNegotiation });
    await c.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(here, 'server.mjs'), '--network=ask'], stderr: 'ignore' }));
    const r = await c.callTool({ name: 'launch', arguments: { board: 'adafruit_magtag_2.9_grayscale', run: false, network: 'online' } });
    check(r.isError && /can't ask/.test(r.content[0].text), `--network=ask with a client that can't ask (${era}): refused, saying how to allow it`);
    await c.close();
}
// The Streamable HTTP transport (--http=PORT): a client that connects to a running server, on each protocol era.
for (const [era, versionNegotiation] of ERAS) {
    const { spawn } = await import('node:child_process');
    const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
    const port = 18000 + (process.pid % 1000);
    const proc = spawn(process.execPath, [path.join(here, 'server.mjs'), `--http=${port}`], { stdio: ['ignore', 'ignore', 'pipe'] });
    await new Promise((resolve) => { proc.stderr.on('data', (d) => { if (/MCP server on/.test(String(d))) resolve(); }); setTimeout(resolve, 8000); });
    const c = new Client({ name: 'circuitpython-wasm-test-http', version: '0.1.0' }, { versionNegotiation });
    let ok = false, detail = '';
    try {
        await c.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
        const r = await c.callTool({ name: 'launch', arguments: { board: 'generic', code: 'print(6 * 7)' } });
        await c.callTool({ name: 'wait', arguments: { until: 'idle', timeout_ms: 15000 } });
        const all = (r.content?.[0]?.text || '') + ((await c.callTool({ name: 'console', arguments: {} })).content?.[0]?.text || '');
        detail = (all.match(/42/) || ['no 42 in: ' + all.slice(-120)])[0];
        ok = !r.isError && /42/.test(all);
        await c.close();
    } catch (e) { detail = String(e.message || e); }
    proc.kill();
    check(ok, `--http (${era}): a client over MCP's Streamable HTTP launches a board and reads its console (${detail})`);
}
web.close();
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
