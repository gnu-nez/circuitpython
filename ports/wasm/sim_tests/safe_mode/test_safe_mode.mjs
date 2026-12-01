// Simulated safe mode (TODO S): CircuitPython's own supervisor/shared/safe_mode.c, the reason carried across a chip
// reset in the saved word (port/chip_reset.c), the start-up as main() (port/port_step.c), the USB checks as usb_desc.c's
// (port/usb_device_sim.c).  Each way in, with CircuitPython's own messages, and each negative control:
//   - microcontroller.on_next_reset(RunMode.SAFE_MODE): the next start in safe mode, PROGRAMMATIC;
//   - a reset in the start-up window (1 s): USER ("You pressed the reset button during boot."); a reset after it: none;
//   - safemode.py: it runs and sees the reason; one that raises gives SAFEMODE_PY_ERROR; one that resets, a normal start;
//   - a HID boot device with the console and drive on: USB_BOOT_DEVICE_NOT_INTERFACE_ZERO; with them off: none;
//   - more USB endpoints than the chip's: USB_TOO_MANY_ENDPOINTS.
// On the Pico 2 W, and the MagTag for the ESP32-S2's 5 IN endpoints (the window waited for only where the case says).
//   node sim_tests/safe_mode/test_safe_mode.mjs        (from ports/wasm; the Pico 2 W built)
import { Simulator } from '../../mcp/simulator.mjs';
import { tempDir } from '../tmpdir.mjs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log('   got:', JSON.stringify(got).slice(0, 400)); } };
const SAFE = 'Running in safe mode! Not running saved code.';
const ask = 'import microcontroller\nmicrocontroller.on_next_reset(microcontroller.RunMode.SAFE_MODE)\nmicrocontroller.reset()\n';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A board with these files; run code.py, wait for `until`, give back its console and drive.
async function run(files, { until, wait = false, resetAt = null, settle = 300, probe = null, board = 'raspberry_pi_pico2_w' } = {}) {
    const drive = tempDir('safemode-');
    for (const [n, c] of Object.entries(files)) writeFileSync(path.join(drive, n), c);
    const sim = new Simulator({ board, drive, safeModeWait: wait });
    await sim.start();
    const host = probe ? sim.bus.usbHidHost() : null;     // (before the run: the host records from when it's there)
    sim.runFile('/code.py');
    if (resetAt !== null) { await sleep(resetAt); sim.pressReset(); }
    await sim.waitFor({ timeoutMs: 30000, until: () => until.test(sim.readConsole({ all: true })) });
    await sleep(settle);
    const out = sim.readConsole({ all: true });
    const seen = probe ? probe(host) : null;
    sim.close();
    return { out, drive, seen };
}

{   // Asked for by the program.
    const { out } = await run({ 'code.py': ask }, { until: /safe mode because/ });
    check(out.includes(SAFE) && out.includes('The `microcontroller` module was used to boot into safe mode.') && !out.includes('Code done running.'),
        'microcontroller.on_next_reset(RunMode.SAFE_MODE): the next start in safe mode, its reason, no "Code done running."', out);
}
{   // The start-up window: a reset in it, and one after it.
    const inWin = await run({ 'code.py': 'print("CODE RAN")\n' }, { wait: true, resetAt: 300, until: /safe mode because|CODE RAN/ });
    check(inWin.out.includes('You pressed the reset button during boot.') && !inWin.out.includes('CODE RAN'),
        'a reset 300 ms into the 1 s start-up window: safe mode, USER, code.py not run', inWin.out);
    const after = await run({ 'code.py': 'import time\nprint("CODE RAN")\ntime.sleep(3)\n' }, { wait: true, resetAt: 1600, until: /CODE RAN[\s\S]*CODE RAN|safe mode because/, settle: 500 });
    check(!after.out.includes(SAFE) && (after.out.match(/CODE RAN/g) || []).length >= 2,
        'a reset after the window (1.6 s): no safe mode, code.py runs again', after.out);
}
{   // safemode.py.
    const sees = await run({ 'code.py': ask, 'safemode.py': 'import supervisor\nprint("SAFEMODE.PY sees", supervisor.runtime.safe_mode_reason)\n' }, { until: /Press any key/ });
    check(sees.out.includes('SAFEMODE.PY sees supervisor.SafeModeReason.PROGRAMMATIC') && sees.out.includes(SAFE),
        'safemode.py runs in safe mode and sees supervisor.runtime.safe_mode_reason', sees.out);
    const raises = await run({ 'code.py': ask, 'safemode.py': 'raise ValueError("oops")\n' }, { until: /Press any key/ });
    check(raises.out.includes('ValueError: oops') && raises.out.includes('Error in safemode.py.'),
        'a safemode.py that raises: the reason becomes "Error in safemode.py."', raises.out);
    const recovers = await run({
        'boot.py': 'import storage\nstorage.remount("/", readonly=False)\n',
        'code.py': 'import os, microcontroller\nif "asked" not in os.listdir("/"):\n    open("/asked", "w").close()\n' + ask.split('\n').slice(1).map((l) => (l ? '    ' + l : l)).join('\n') + 'print("CODE RAN AFTER RECOVERY")\n',
        'safemode.py': 'import microcontroller\nprint("SAFEMODE.PY: resetting")\nmicrocontroller.reset()\n' }, { until: /AFTER RECOVERY|Traceback/ });
    check(recovers.out.includes('SAFEMODE.PY: resetting') && recovers.out.includes('CODE RAN AFTER RECOVERY') && !recovers.out.includes(SAFE),
        'a safemode.py that resets: a normal start, code.py runs, no safe-mode message', recovers.out);
}
{   // The USB checks.
    const kb = 'import usb_hid\nusb_hid.enable((usb_hid.Device.KEYBOARD,), boot_device=1)\n';
    const first = await run({ 'boot.py': kb, 'code.py': 'print("CODE RAN")\n' }, { until: /safe mode because|CODE RAN/ });
    check(first.out.includes('Boot device must be first (interface #0).'),
        'a HID boot device with the console and drive before it: safe mode, USB_BOOT_DEVICE_NOT_INTERFACE_ZERO', first.out);
    // (With the USB console and drive off, a computer sees neither its prints nor its files, as on a board: code.py
    // types a key on the boot keyboard instead, which the host sees.)
    const ok = await run({ 'boot.py': 'import usb_cdc, storage\nusb_cdc.disable()\nstorage.disable_usb_drive()\n' + kb,
        'code.py': 'import usb_hid\nkb = usb_hid.devices[0]\nkb.send_report(bytes([0, 0, 4, 0, 0, 0, 0, 0]))\nkb.send_report(bytes(8))\n' },
        { until: /Code done running/, probe: (host) => host.reports().length });
    check(!ok.out.includes(SAFE) && ok.seen >= 2,
        `the same boot device with the console and drive off: no safe mode, code.py runs (the host got ${ok.seen} keyboard reports)`, { out: ok.out, reports: ok.seen });
    const many = await run({ 'boot.py': 'import usb_cdc, usb_hid, usb_midi\nusb_cdc.enable(console=True, data=True)\nusb_midi.enable()\n'
        + 'usb_hid.enable((usb_hid.Device.KEYBOARD, usb_hid.Device.MOUSE, usb_hid.Device.CONSUMER_CONTROL))\nimport usb_video\nusb_video.enable_framebuffer(128, 96)\n',
        'code.py': 'print("CODE RAN")\n' }, { until: /safe mode because|CODE RAN/ });
    check(many.out.includes('USB devices need more endpoints than are available.'),
        'more USB endpoints than the RP2350\'s 8 pairs: safe mode, USB_TOO_MANY_ENDPOINTS', many.out);
}
{   // The MagTag's ESP32-S2: 7 endpoint pairs but only 5 IN (ports/espressif/mpconfigport.mk), counted as usb_desc.c
    // counts them (IN from 1, the control endpoint's; each CDC 2, the drive 1, HID 1).
    const m = { board: 'adafruit_magtag_2.9_grayscale', until: /CODE RAN|safe mode because/ };
    const code = { 'code.py': 'import usb_cdc\nprint("CODE RAN", usb_cdc.data is not None)\n' };
    const defaults = await run({ ...code }, m);
    check(defaults.out.includes('CODE RAN') && !defaults.out.includes(SAFE), 'the MagTag with its default USB: no safe mode', defaults.out);
    const five = await run({ ...code, 'boot.py': 'import usb_cdc, usb_hid, storage\nusb_cdc.enable(console=True, data=True)\nusb_hid.disable()\nstorage.disable_usb_drive()\n' }, m);
    check(five.out.includes('CODE RAN True') && !five.out.includes(SAFE), 'the MagTag, CDC data with HID and the drive off (5 IN endpoints): it fits, usb_cdc.data there', five.out);
    const six = await run({ ...code, 'boot.py': 'import usb_cdc, usb_hid\nusb_cdc.enable(console=True, data=True)\nusb_hid.disable()\n' }, m);
    check(six.out.includes('USB devices need more endpoints than are available.'), 'the MagTag, CDC data with only HID off (6 IN endpoints, of 5): safe mode', six.out);
}
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
