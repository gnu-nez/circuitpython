// The MagTag's alarms (common-hal/alarm, port/port_step.c), checked against
// what CircuitPython does on the ESP32-S2 (ports/espressif):
// - over USB (the default) CircuitPython only pretends to deep sleep: its
//   messages, and the reset reason stays what it was; on battery it really
//   sleeps: silent, and reset_reason is DEEP_SLEEP_ALARM;
// - alarm.touch.TouchAlarm on D10 (the ESP32-S2's touch sensor) wakes it;
// - preserve_dios would hold a pin through the sleep (gpio_hold_en), but in
//   CircuitPython 11.0.1 the VM ends before the sleep with every object's
//   finaliser, and DigitalInOut has one since 11: the LED's, though in
//   preserve_dios, resets its pin and releases the hold, so the LED is off
//   while asleep, as on a board with 11.0.1 (CircuitPython 10 kept it on);
//   every other pin is reset to the chip's reset state, an input with the
//   pull-up on (A1 reads high, not driven); a deinitialised DigitalInOut and
//   an input-only pin (GPIO46) in the list are skipped, not a crash;
// - after the wake nothing is held, over USB or on battery: the LED can be
//   written; deinitialising its DigitalInOut resets it (the status LED is
//   pulled down: off).
// And, with the display: Ctrl-C while its background task finishes a refresh (at the end).
import { tempDir } from '../../tmpdir.mjs';      // (its temporary folders removed when it exits)
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const GPIO_DIRECTION = 1, GPIO_VALUE = 2, GPIO_PULL = 3;

const program = [
    'import alarm, board, digitalio, microcontroller',
    'print("boot", microcontroller.cpu.reset_reason, alarm.wake_alarm)',
    'if alarm.wake_alarm is None:',
    '    led = digitalio.DigitalInOut(board.LED)',
    '    led.switch_to_output(True)',
    '    a1 = digitalio.DigitalInOut(board.A1)',
    '    a1.switch_to_output(True)',
    '    gone = digitalio.DigitalInOut(board.D11)',
    '    gone.deinit()                                       # deinitialised: skipped',
    '    io46 = digitalio.DigitalInOut(microcontroller.pin.GPIO46)   # input only: the chip can\'t hold it',
    '    alarm.exit_and_deep_sleep_until_alarms(alarm.touch.TouchAlarm(pin=board.D10), preserve_dios=[led, gone, io46])',
    'led = digitalio.DigitalInOut(board.LED)',
    'led.switch_to_output(False)',
    'print("after the wake, writing the LED False: it reads", led.value)',
    'led.deinit()',
    'print("woke by", type(alarm.wake_alarm).__name__, alarm.wake_alarm.pin)',
].join('\n');

for (const power of ['usb', 'battery']) {
    const drive = await tempDir('alarm-');
    await writeFile(path.join(drive, 'code.py'), program);
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive });
    await sim.start();
    sim.setPower(power);
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 15000, until: () => Boolean(sim.state().deepSleep) || /Traceback/.test(sim.readConsole({ all: true })) });
    const asleep = sim.state();
    const ledAsleep = sim.devices.led.on;
    const a1 = sim.bus._slot(18), io46 = sim.bus._slot(46);
    const a1State = { dir: a1[GPIO_DIRECTION], value: a1[GPIO_VALUE], pull: a1[GPIO_PULL] };
    const io46Driven = io46[GPIO_DIRECTION] !== 0;
    sim.devices.touch.D10.touch(true);
    await sim.waitFor({ timeoutMs: 15000, until: () => /woke by|Traceback/.test(sim.readConsole({ all: true })) });
    sim.devices.touch.D10.touch(false);
    await sim.waitFor({ timeoutMs: 5000, minMs: 100, until: () => sim.state().phase !== 'code' });
    const out = sim.readConsole({ all: true });
    const ledAfter = sim.devices.led.on;
    const usb = power === 'usb';
    check(!/Traceback/.test(out) && /touch on GPIO10/.test(String(asleep.deepSleep)),
        `${power}: asleep, waiting for ${asleep.deepSleep}; a deinitialised DigitalInOut and GPIO46 in preserve_dios are no trouble${/Traceback/.test(out) ? ` (${out.split('\n').slice(-3).join(' | ')})` : ''}`);
    check(usb ? /Pretending to deep sleep until alarm, CTRL-C or file write\./.test(out) && /Woken up by alarm\./.test(out)
              : !/Pretending|Woken up/.test(out),
        usb ? 'usb: CircuitPython\'s messages ("Pretending to deep sleep ...", "Woken up by alarm.")' : 'battery: no messages (the chip really sleeps)');
    check(/woke by TouchAlarm board.D10/.test(out) && (usb ? /boot microcontroller.ResetReason.POWER_ON <TouchAlarm/.test(out)
              : /boot microcontroller.ResetReason.DEEP_SLEEP_ALARM <TouchAlarm/.test(out)),
        `${power}: woken by the TouchAlarm on D10, reset_reason ${usb ? 'kept (POWER_ON)' : 'DEEP_SLEEP_ALARM'}`);
    check(!ledAsleep && a1State.dir === 0 && a1State.pull === 1 && a1State.value === 1 && !io46Driven,
        `${power}: asleep, the LED in preserve_dios is off (${ledAsleep}), its DigitalInOut's finaliser having reset it as the VM ended, as 11.0.1 does; A1, not preserved, is reset as the ESP32-S2 resets it: an input with the pull-up, reading high (${JSON.stringify(a1State)}); GPIO46 not held`);
    check(/writing the LED False: it reads False/.test(out),
        `${power}: after the wake the LED isn't held and can be written`);
    check(!ledAfter, `${power}: deinitialising the LED's DigitalInOut resets it (the status LED is pulled down): off (${ledAfter})`);
    sim.close();
}
// Ctrl-C (the page's Stop; a Reset is delivered the same way) arriving while the e-paper display
// finishes a refresh in a background task: the display's stop sequence waits between commands, and
// that wait used to raise the waiting KeyboardInterrupt right there, where nothing can catch it:
// "FATAL: uncaught NLR", then abort(), the board dead (review finding R33).  The interrupt is
// delivered here from the stop sequence's own first transfer, so it arrives at exactly that moment.
{
    const drive = await tempDir('magtag-stop-');
    await writeFile(path.join(drive, 'code.py'), 'import board, displayio, time\nd = board.DISPLAY\nd.root_group = displayio.Group()\ntime.sleep(d.time_to_refresh + 0.05)\nd.refresh()\nprint("refresh started")\nwhile True:\n    time.sleep(0.05)\n');
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive });
    let crash = null, sent = false, armed = false;
    const onCrash = (e) => { crash = crash || e; };
    process.on('uncaughtException', onCrash);
    process.on('unhandledRejection', onCrash);
    await sim.start();
    const tap = sim.bus.tap;
    sim.bus.tap = (e) => { tap?.(e); if (armed && !sent && e.kind === 'spi') { sent = true; sim.interrupt(); } };
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 15000, until: () => /refresh started/.test(sim.log) });
    armed = true;                                   // from here on, the display's transfers are its background task's
    await sim.waitFor({ timeoutMs: 15000, until: () => crash !== null || (sent && sim.state().phase !== 'code') });
    process.off('uncaughtException', onCrash);
    process.off('unhandledRejection', onCrash);
    const out = sim.readConsole({ all: true });
    check(sent && crash === null && /KeyboardInterrupt/.test(out) && sim.state().phase !== 'code',
        `Ctrl-C while the display's background task sends its stop sequence: ${crash ? `the build stopped (${String(crash.message || crash).slice(0, 60)})` : 'no crash'}, the program ends with KeyboardInterrupt (${/KeyboardInterrupt/.test(out)})`);
    try { sim.close(); } catch { /* a crashed build */ }
}
// A program run again while the e-paper display is still refreshing (the page's Run pressed twice,
// a save soon after a run).  The restart waits for the panel, and the display's stop sequence,
// sent from a background task meanwhile, makes its delays with no program running.  Such a
// delay used to ask the VM for a pause; nothing could take it then, so the next program took it
// at its first check, which in an import of a Python library is in the middle of the import:
// "KeyError: __main__" (review finding R53).
{
    const drive = await tempDir('magtag-rerun-');
    await writeFile(path.join(drive, 'code.py'), 'import board, displayio\nd = board.DISPLAY\nd.root_group = displayio.Group()\nd.refresh()\nprint("refreshing, and ending")\n');
    await writeFile(path.join(drive, 'two.py'), 'import neopixel\nprint("second run: imported")\n');
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive });
    await sim.start();
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 15000, until: () => /refreshing, and ending/.test(sim.log) && sim.state().phase !== 'code' });
    await new Promise((r) => setTimeout(r, 200));
    const from = sim.log.length;
    sim.runFile('/two.py');
    await sim.waitFor({ timeoutMs: 15000, until: () => sim.log.length > from && sim.state().phase !== 'code' });
    const out = sim.log.slice(from).replace(/\r/g, '').trim().split('\n').filter((l) => l && !/Code done|Press any/.test(l)).join(' | ');
    check(/second run: imported/.test(out) && !/Error/.test(out), `a program run again while the display still refreshes imports its library: ${out.slice(0, 120)}`);
    sim.close();
}
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
