// The web workflow, CircuitPython's own (supervisor/shared/web_workflow), on each board whose real 11.0.1 firmware
// has it: over an AirLift (the PyPortal, the Fruit Jam) and over the Wi-Fi radio (the Pico 2 W, the MagTag, the
// Galactic Unicorn; the Cosmic and Stellar are the Galactic's build).  With settings.toml's
// CIRCUITPY_WIFI_SSID, CIRCUITPY_WIFI_PASSWORD and CIRCUITPY_WEB_API_PASSWORD, and the network on, the
// board joins (its ESP32, or its radio), shows its address on the status bar, and answers browsers on its network
// (the network bridge's visitors): the JSON endpoints, the file API with its password, the pages, the
// serial page's websocket (output, input, Ctrl-C) and the display page's (RFB).  A file written through it
// auto-reloads the program, as on a board: an idle board runs it again, a running one stops ("Code stopped
// by auto-reload"), the REPL holds it off.  Without settings.toml the bar says "Wi-Fi: off".  A port on this
// computer reaches it too (sim.forward(): real fetch and WebSocket), and so does the local relay's --forward to a page
// (here a Node one on the relay's backend, as the page's).  On the Wi-Fi boards, mDNS: its hostname by the port's
// rule, and another board's web workflow in /cp/devices.json.  A board not built is skipped.
//   node sim_tests/net/test_web_workflow.mjs     (from ports/wasm, the PyPortal and Fruit Jam built)
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { tempDir } from '../tmpdir.mjs';
import { Simulator, findBuild } from '../../mcp/simulator.mjs';
import { startRelay } from '../../tools/netrelay.mjs';
import { http, websocket } from './visitor.mjs';

let failed = 0;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${ok || !detail ? '' : `\n     ${String(detail).slice(0, 600)}`}`); if (!ok) failed++; };
const SETTINGS = 'CIRCUITPY_WIFI_SSID = "simnet"\nCIRCUITPY_WIFI_PASSWORD = "simpassword"\nCIRCUITPY_WEB_API_PASSWORD = "passw0rd"\n';
const AUTH = { Authorization: 'Basic ' + Buffer.from(':passw0rd').toString('base64') };
const text = (t) => t.replace(/^\u{1F40D}/u, '').replace(/ \S+$/, '');       // a title without the snake and the version
const count = (s, re) => (s.match(re) || []).length;
const pause = (sim, ms) => sim.waitFor({ timeoutMs: ms + 1000, minMs: ms });

const AIRLIFT = ['adafruit_pyportal', 'adafruit_fruit_jam'];
const ARGS = process.argv.slice(2);
const BOARDS = [];
for (const b of ARGS.length ? ARGS : ['adafruit_pyportal', 'adafruit_fruit_jam', 'raspberry_pi_pico2_w', 'adafruit_magtag_2.9_grayscale', 'pimoroni_galactic_unicorn']) {
    if (ARGS.length || await findBuild(b)) BOARDS.push(b);
    else console.log(`SKIP ${b}: not built`);
}
const NAMES = {
    adafruit_pyportal: ['Adafruit PyPortal', 'pyportal', 0x239A, 0x8036],
    adafruit_fruit_jam: ['Adafruit Fruit Jam', 'adafruit_fruit_jam', 0x239A, 0x816C],
    raspberry_pi_pico2_w: ['Raspberry Pi Pico 2 W', 'raspberry_pi_pico2_w', 0x239A, 0x8162],
    'adafruit_magtag_2.9_grayscale': ['Adafruit MagTag', 'adafruit_magtag_2.9_grayscale', 0x239A, 0x80E6],
    pimoroni_galactic_unicorn: ['Pimoroni Galactic Unicorn', 'pimoroni_galactic_unicorn', 0x2E8A, 0x0000],
};

async function boot(board, files, network = { backend: 'standins' }) {
    const drive = await tempDir('web-workflow-');
    for (const [n, c] of Object.entries(files)) writeFileSync(path.join(drive, n), c);
    const sim = new Simulator({ board, drive, network });
    await sim.start();
    return sim;
}

for (const board of BOARDS) {
    const [boardName, boardId, vid, pid] = NAMES[board];

    // No settings.toml: no web workflow, and the bar says so.
    {
        const sim = await boot(board, { 'code.py': 'print("hi")\n' });
        sim.runFile('/code.py');
        await sim.waitFor({ timeoutMs: 20000, minMs: 50, until: () => /Press any key/.test(sim.log) });
        const t = sim.titles.map(text);
        check(t.length > 0 && t.every((x) => x.startsWith('Wi-Fi: off ')), `${board}: without settings.toml the bar starts "Wi-Fi: off" (${JSON.stringify(t)})`, t);
        check(sim.network.listening().length === 0, `${board}: ... and nothing listens`);
        sim.close();
    }

    // Settings and the network: the board joins, listens on port 80, and shows its address.
    const sim = await boot(board, { 'settings.toml': SETTINGS, 'code.py': 'print("hello")\n' });
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 20000, minMs: 50, until: () => /Press any key/.test(sim.log) && sim.network.listening().includes(80) });
    check(JSON.stringify(sim.network.listening()) === '[80]', `${board}: the web workflow listens on port 80 (${JSON.stringify(sim.network.listening())})`, sim.readConsole({ all: true }));
    const titles = sim.titles.map(text);
    const ip = (titles.at(-1) || '').split(' ')[0];
    check(/^192\.168\.4\.\d+$/.test(ip) && titles.at(-1) === `${ip} Done`, `${board}: the bar shows the board's address ("${titles.at(-1)}")`, JSON.stringify(titles));

    // The JSON endpoints.
    let r = await http(sim, 80, { path: '/cp/version.json' });
    let j = r.status === 200 ? JSON.parse(r.body) : {};
    check(r.status === 200 && j.board_name === boardName && j.board_id === boardId && j.creator_id === vid && j.creation_id === pid
        && j.ip === ip && j.port === 80 && j.web_api_version === 4 && /^11\.0\.1/.test(j.version),
        `${board}: /cp/version.json (${boardName}, ${boardId}, its USB IDs, ${ip}, port 80)`, r.body);
    if (AIRLIFT.includes(board)) {
        r = await http(sim, 80, { path: '/cp/devices.json' });
        check(r.status === 200 && JSON.stringify(JSON.parse(r.body)) === '{"total":0,"devices":[]}', `${board}: /cp/devices.json (no mDNS on this board: none found)`, r.body);
    } else {
        // mDNS: its hostname (the port's rule), and another board running the web workflow on the simulated LAN.
        const want = board.startsWith('adafruit_magtag') ? /^cpy-2\.9_grayscale-[0-9a-f]{12}$/ : /^cpy-[0-9a-f]{6}$/;
        check(want.test(j.hostname), `${board}: version.json's hostname, its mDNS name by the port's rule ("${j.hostname}")`);
        const other = await boot(board, { 'settings.toml': SETTINGS + 'CIRCUITPY_WEB_INSTANCE_NAME = "the other one"\n', 'code.py': 'pass\n' });
        other.runFile('/code.py');
        await other.waitFor({ timeoutMs: 20000, minMs: 50, until: () => /Press any key/.test(other.log) && other.network.listening().includes(80) });
        r = await http(sim, 80, { path: '/cp/devices.json' });
        const d = r.status === 200 ? JSON.parse(r.body) : {};
        check(r.status === 200 && d.total === 1 && d.devices[0].instance_name === 'the other one' && d.devices[0].port === 80 && d.devices[0].ip === '192.168.4.2',
            `${board}: /cp/devices.json finds the other board's web workflow over mDNS`, r.body);
        other.close();
    }
    r = await http(sim, 80, { path: '/cp/diskinfo.json' });
    j = r.status === 200 ? JSON.parse(r.body) : [];
    check(r.status === 200 && Array.isArray(j) && j.some((d) => d.root === '/' && d.writable === true), `${board}: /cp/diskinfo.json (CIRCUITPY, writable through the workflow)`, r.body);

    // The file API: its password, a listing, a file read back.
    r = await http(sim, 80, { path: '/fs/', headers: { Accept: 'application/json' } });
    check(r.status === 401, `${board}: /fs/ without the password: 401 (${r.status})`);
    r = await http(sim, 80, { path: '/fs/', headers: { Authorization: 'Basic ' + Buffer.from(':wrong').toString('base64'), Accept: 'application/json' } });
    check(r.status === 401, `${board}: /fs/ with a wrong password: 401 (${r.status})`);
    r = await http(sim, 80, { path: '/fs/', headers: { ...AUTH, Accept: 'application/json' } });
    j = r.status === 200 ? JSON.parse(r.body) : { files: [] };
    check(r.status === 200 && j.files.some((f) => f.name === 'code.py' && f.file_size === 15) && j.writable === true, `${board}: /fs/ lists the drive (code.py, 15 bytes)`, r.body);
    r = await http(sim, 80, { path: '/fs/code.py', headers: AUTH });
    check(r.status === 200 && r.body.toString() === 'print("hello")\n', `${board}: GET /fs/code.py gives the file`, r.body);

    // A write: the idle board runs its program again (auto-reload), as main.c's wait does.
    const reloads = count(sim.log, /soft reboot/g);
    r = await http(sim, 80, { method: 'PUT', path: '/fs/new.txt', headers: AUTH, body: 'written over the web workflow\n' });
    check(r.status === 201, `${board}: PUT /fs/new.txt: 201 (${r.status})`);
    r = await http(sim, 80, { path: '/fs/new.txt', headers: AUTH });
    check(r.status === 200 && r.body.toString() === 'written over the web workflow\n', `${board}: ... read back`, r.body);
    check(sim.fat.read('/new.txt') && Buffer.from(sim.fat.read('/new.txt')).toString() === 'written over the web workflow\n', `${board}: ... on the board's drive`);
    await sim.waitFor({ timeoutMs: 5000, minMs: 50, until: () => count(sim.log, /soft reboot/g) > reloads && /Press any key[^]*$/.test(sim.log.slice(sim.log.lastIndexOf('soft reboot'))) });
    const after = sim.log.slice(sim.log.lastIndexOf('soft reboot'));
    check(after.startsWith('soft reboot\ncode.py output:\nhello\n\nCode done running.\nAuto-reload is on.'), `${board}: ... and the idle board runs code.py again ("soft reboot")`, JSON.stringify(after));

    // A folder, a move and a delete (each auto-reloads too).
    r = await http(sim, 80, { method: 'PUT', path: '/fs/sub/', headers: AUTH });
    check(r.status === 201, `${board}: PUT /fs/sub/ makes a folder (${r.status})`);
    r = await http(sim, 80, { method: 'MOVE', path: '/fs/new.txt', headers: { ...AUTH, 'X-Destination': '/fs/sub/moved.txt' } });
    check(r.status === 201, `${board}: MOVE /fs/new.txt to /fs/sub/moved.txt (${r.status})`);
    r = await http(sim, 80, { path: '/fs/sub/', headers: { ...AUTH, Accept: 'application/json' } });
    check(r.status === 200 && JSON.parse(r.body).files.map((f) => f.name).join() === 'moved.txt', `${board}: ... the folder holds it`, r.body);
    r = await http(sim, 80, { method: 'DELETE', path: '/fs/sub/moved.txt', headers: AUTH });
    check(r.status === 204, `${board}: DELETE it: 204 (${r.status})`);
    r = await http(sim, 80, { path: '/fs/sub/moved.txt', headers: AUTH });
    check(r.status === 404, `${board}: ... then 404 (${r.status})`);

    // The pages, compressed as the firmware keeps them.
    for (const [p, type] of [['/', 'text/html'], ['/code/', 'text/html'], ['/fs/', 'text/html'], ['/cp/serial/', 'text/html'], ['/serial.js', 'text/javascript'], ['/directory.js', 'text/javascript']]) {
        r = await http(sim, 80, { path: p, headers: { ...AUTH, Accept: 'text/html' } });
        check(r.status === 200 && (r.headers['content-type'] || '').startsWith(type) && r.headers['content-encoding'] === 'gzip' && r.body.length > 100,
            `${board}: ${p}: ${type}, gzip (${r.status}, ${r.body?.length} B)`, r.raw || JSON.stringify(r.headers));
    }

    // The serial page's websocket: what the board prints, Ctrl-C, Enter to the REPL, a statement.
    await sim.writeDriveFile('code.py', 'import time\nn = 0\nwhile True:\n    print("tick", n)\n    n += 1\n    time.sleep(0.2)\n');
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 5000, minMs: 50, until: () => /tick 2/.test(sim.log) });
    const ws = await websocket(sim, 80, '/cp/serial/', AUTH);
    check(ws?.ok, `${board}: /cp/serial/: the websocket handshake (${JSON.stringify(ws?.head?.split('\r\n')[0])})`, ws?.head);
    await pause(sim, 800);
    let out = ws.frames().map((f) => f.text).join('');
    check(/\x1b\]0;\u{1F40D}\S+ code\.py \S+\x1b\\/u.test(out) && /tick \d+\r\n/.test(out), `${board}: ... the status bar's title, then what the program prints`, JSON.stringify(out));
    ws.send('\x03');
    await sim.waitFor({ timeoutMs: 5000, minMs: 50, until: () => sim.state().phase !== 'code' });
    await pause(sim, 300);
    out = ws.frames().map((f) => f.text).join('');
    check(sim.state().phase === 'idle' && /KeyboardInterrupt/.test(out) && /Press any key to enter the REPL/.test(out), `${board}: ... Ctrl-C from the page stops the program`, JSON.stringify(out));
    ws.send('\r');
    await sim.waitFor({ timeoutMs: 5000, minMs: 50, until: () => sim.state().phase === 'repl' });
    await pause(sim, 300);
    out = ws.frames().map((f) => f.text).join('');
    check(sim.state().phase === 'repl' && /\r\n>>> $/.test(out), `${board}: ... a key from the page enters the REPL`, JSON.stringify(out));
    ws.send('print(6 * 7)\r');
    await pause(sim, 600);
    out = ws.frames().map((f) => f.text).join('');
    check(out.includes('print(6 * 7)\r\n42\r\n>>> '), `${board}: ... a statement typed there runs`, JSON.stringify(out));
    check(sim.log.includes('>>> print(6 * 7)\n42\n'), `${board}: ... and shows on the board's own console too`);

    // The REPL holds auto-reload off.
    const before = count(sim.log, /soft reboot/g);
    r = await http(sim, 80, { method: 'PUT', path: '/fs/held.txt', headers: AUTH, body: 'x' });
    await pause(sim, 1500);
    check(r.status === 201 && count(sim.log, /soft reboot/g) === before && sim.state().phase === 'repl', `${board}: a write at the REPL doesn't reload`);
    // Ctrl-D from the page: the board's soft reboot, then the program, by itself.
    ws.send('\x04');
    await sim.waitFor({ timeoutMs: 5000, minMs: 50, until: () => /tick 1\n/.test(sim.log.slice(sim.log.lastIndexOf('soft reboot'))) });
    check(count(sim.log, /soft reboot/g) === before + 1 && /soft reboot\ncode\.py output:\ntick 0\n/.test(sim.log.slice(sim.log.lastIndexOf('soft reboot'))),
        `${board}: Ctrl-D from the page: "soft reboot", then code.py`, JSON.stringify(sim.log.slice(-200)));

    // A running program: a write stops it (auto-reload), and it runs again after the delay.
    await sim.writeDriveFile('code.py', 'import time, supervisor\nprint("reason", supervisor.runtime.run_reason)\nwhile True:\n    time.sleep(0.2)\n');
    sim.interrupt();
    await sim.waitFor({ timeoutMs: 5000, until: () => sim.state().phase !== 'code' });
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 5000, minMs: 50, until: () => /reason supervisor\.RunReason\.\w+\n$/.test(sim.log) });
    const mark = sim.log.length;
    r = await http(sim, 80, { method: 'PUT', path: '/fs/a.txt', headers: AUTH, body: 'A' });
    await sim.waitFor({ timeoutMs: 5000, minMs: 50, until: () => /AUTO_RELOAD/.test(sim.log.slice(mark)) });
    check(/\nCode stopped by auto-reload\. Reloading soon\.\nsoft reboot\ncode\.py output:\nreason supervisor\.RunReason\.AUTO_RELOAD\n/.test(sim.log.slice(mark)),
        `${board}: a write while the program runs: "Code stopped by auto-reload. Reloading soon.", then it runs again (run_reason AUTO_RELOAD)`, JSON.stringify(sim.log.slice(mark)));
    sim.interrupt();
    await sim.waitFor({ timeoutMs: 5000, until: () => sim.state().phase !== 'code' });

    // The display page's websocket: the Remote Framebuffer protocol's greeting.
    const dws = await websocket(sim, 80, '/cp/display/', AUTH);
    await pause(sim, 500);
    const greet = dws?.frames().map((f) => f.text).join('') || '';
    check(dws?.ok && greet.startsWith('RFB 003.008\n'), `${board}: /cp/display/: the RFB greeting (${JSON.stringify(greet.slice(0, 12))})`, dws?.head);
    dws?.close();

    // A port on this computer: real fetch and a real WebSocket.
    const f = await sim.forward();
    let res = await fetch(f.url + 'cp/version.json');
    check(res.status === 200 && (await res.json()).board_name === boardName, `${board}: through ${f.url}: version.json with fetch()`);
    res = await fetch(f.url + 'fs/code.py', { headers: AUTH });
    check(res.status === 200 && (await res.text()).startsWith('import time, supervisor'), `${board}: ... the file API`);
    const real = new WebSocket(f.url.replace('http', 'ws') + 'cp/serial/', { headers: AUTH });
    let got = '';
    real.onmessage = (e) => { got += typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data); };
    await new Promise((resolve) => { real.onopen = resolve; real.onerror = resolve; setTimeout(resolve, 5000); });
    real.send('print("over a real socket")\r');
    await pause(sim, 800);
    check(got.includes('over a real socket\r\n>>> ') || got.includes('over a real socket'), `${board}: ... a real WebSocket to the serial page`, JSON.stringify(got.slice(-200)));
    real.close();
    await pause(sim, 200);
    sim.close();

    // The network off: the board can't join; the bar says it has no address.
    const off = await boot(board, { 'settings.toml': SETTINGS, 'code.py': 'print("hi")\n' }, null);
    off.runFile('/code.py');
    await off.waitFor({ timeoutMs: 20000, minMs: 50, until: () => /Press any key/.test(off.log) });
    await pause(off, 500);
    const tt = off.titles.map(text);
    // (An AirLift that can't join says it has no address; a Wi-Fi radio that can't is turned off again.)
    const offBar = AIRLIFT.includes(board) ? 'Wi-Fi: No IP Done' : 'Wi-Fi: off Done';
    check(off.network.listening().length === 0 && tt.at(-1) === offBar, `${board}: the network off: nothing listens, the bar "${offBar.slice(0, -5)}" (${JSON.stringify(tt.at(-1))})`, JSON.stringify(tt));
    off.close();

    // The local relay's --forward, to a page on the relay (the first board only).
    if (board === BOARDS[0]) {
        const relay = await startRelay({ port: 0, forward: [{ host: 0, board: 80 }], log: () => {} });
        const page = await boot(board, { 'settings.toml': SETTINGS, 'code.py': 'print("hi")\n' }, { backend: 'relay', relayUrl: relay.url });
        page.runFile('/code.py');
        await page.waitFor({ timeoutMs: 20000, minMs: 50, until: () => /Press any key/.test(page.log) && page.network.listening().includes(80) });
        const url = `http://127.0.0.1:${relay.forwards[0].host}/`;
        check(page.network.logLines.some((l) => l.text.includes(`${url} on this computer goes to the board's port 80`)), `${board}: the page's network log says where the relay's forward is (${url})`);
        res = await fetch(url + 'cp/version.json').catch((e) => ({ status: e.message }));
        check(res.status === 200 && (await res.json()).board_name === boardName, `${board}: through the relay's --forward: version.json (${res.status})`);
        const rws = new WebSocket(url.replace('http', 'ws') + 'cp/serial/', { headers: AUTH });
        let rgot = '';
        rws.onmessage = (e) => { rgot += typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data); };
        await new Promise((resolve) => { rws.onopen = resolve; rws.onerror = resolve; setTimeout(resolve, 5000); });
        rws.send('\r');
        await pause(page, 600);
        rws.send('print("through the relay")\r');
        await pause(page, 800);
        check(rgot.includes('through the relay\r\n>>> '), `${board}: ... and the serial page's websocket`, JSON.stringify(rgot.slice(-200)));
        rws.close();
        await pause(page, 200);
        page.close();
        relay.close();
    }
}

console.log(failed ? `== ${failed} failed` : '== all passed');
process.exit(failed ? 1 : 0);
