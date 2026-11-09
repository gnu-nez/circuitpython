// The MagTag's alarms (common-hal/alarm, port/port_step.c), checked against
// what CircuitPython does on the ESP32-S2 (ports/espressif):
// - over USB (the default) CircuitPython only pretends to deep sleep: its
//   messages, and the reset reason stays what it was; on battery it really
//   sleeps: silent, and reset_reason is DEEP_SLEEP_ALARM;
// - alarm.touch.TouchAlarm on D10 (the ESP32-S2's touch sensor) wakes it;
// - preserve_dios holds a pin through the sleep (gpio_hold_en): the LED stays
//   on; every other pin is reset to the chip's reset state, an input with the
//   pull-up on (A1 reads high, not driven); a deinitialised DigitalInOut and
//   an input-only pin (GPIO46) in the list are skipped, not a crash;
// - after the wake, over USB the hold lasts into the next run (writing the
//   LED does nothing) until a DigitalInOut on it is deinitialised, which
//   resets it (the status LED is pulled down: off); on battery the chip
//   reset, so the hold is gone and the LED can be written.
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
    const drive = await mkdtemp(path.join(os.tmpdir(), 'alarm-'));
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
    check(ledAsleep && a1State.dir === 0 && a1State.pull === 1 && a1State.value === 1 && !io46Driven,
        `${power}: asleep, the held LED is on (${ledAsleep}); A1, not preserved, is reset as the ESP32-S2 resets it: an input with the pull-up, reading high (${JSON.stringify(a1State)}); GPIO46 not held`);
    check(usb ? /writing the LED False: it reads True/.test(out) : /writing the LED False: it reads False/.test(out),
        usb ? 'usb: after the wake the LED is still held (writing it False does nothing), as the hold lasts into the next run'
            : 'battery: after the wake the chip has reset, so the LED is no longer held and can be written');
    check(!ledAfter, `${power}: deinitialising the LED's DigitalInOut resets it (the status LED is pulled down): off (${ledAfter})`);
    sim.close();
}
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
