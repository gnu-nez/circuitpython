// The MagTag's alarms (common-hal/alarm, port/port_step.c):
// - over USB (the default) CircuitPython only pretends to deep sleep: its
//   messages, and the reset reason stays what it was;
// - on battery it really sleeps: silent, and reset_reason is DEEP_SLEEP_ALARM;
// - alarm.touch.TouchAlarm on D10 (the ESP32-S2's touch sensor) wakes it;
// - preserve_dios keeps an output's level through the sleep, while the other
//   pins are reset.
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Simulator } from '../../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
async function board(code, power) {
    const drive = await mkdtemp(path.join(os.tmpdir(), 'alarm-'));
    await writeFile(path.join(drive, 'code.py'), code);
    const sim = new Simulator({ board: 'adafruit_magtag_2.9_grayscale', drive });
    await sim.start();
    sim.setPower(power);
    return sim;
}
const program = [
    'import alarm, board, digitalio, microcontroller, time',
    'print("boot", microcontroller.cpu.reset_reason, alarm.wake_alarm)',
    'if alarm.wake_alarm is None:',
    '    led = digitalio.DigitalInOut(board.LED)',
    '    led.switch_to_output(True)',
    '    other = digitalio.DigitalInOut(board.D10)',
    '    other.switch_to_output(True)',
    '    alarm.exit_and_deep_sleep_until_alarms(alarm.touch.TouchAlarm(pin=board.D10), preserve_dios=[led])',
    'print("woke by", type(alarm.wake_alarm).__name__, alarm.wake_alarm.pin)',
].join('\n');

for (const power of ['usb', 'battery']) {
    // D10 is both an output and the touch alarm's pin here: it must be reset as
    // the chip sleeps (it isn't in preserve_dios), so only the LED stays lit.
    const sim = await board(program.replace('    other = digitalio.DigitalInOut(board.D10)\n    other.switch_to_output(True)\n', '    other = digitalio.DigitalInOut(board.A1)\n    other.switch_to_output(True)\n'), power);
    sim.runFile('/code.py');
    await sim.waitFor({ timeoutMs: 15000, until: () => Boolean(sim.state().deepSleep) });
    const asleep = sim.state();
    const led = sim.devices.led.on;
    const a1 = sim.bus.readPin(18);       // A1 is GPIO18 (D11 is button D, which its model holds high)
    sim.devices.touch.D10.touch(true);
    await sim.waitFor({ timeoutMs: 15000, until: () => /woke by/.test(sim.readConsole({ all: true })) });
    sim.devices.touch.D10.touch(false);
    const out = sim.readConsole({ all: true });
    const usb = power === 'usb';
    check(/touch on GPIO10/.test(String(asleep.deepSleep)), `${power}: asleep, waiting for ${asleep.deepSleep}`);
    check(usb ? /Pretending to deep sleep until alarm, CTRL-C or file write\./.test(out) && /Woken up by alarm\./.test(out)
              : !/Pretending|Woken up/.test(out),
        usb ? 'usb: CircuitPython\'s messages ("Pretending to deep sleep ...", "Woken up by alarm.")' : 'battery: no messages (the chip really sleeps)');
    check(new RegExp(`woke by TouchAlarm board.D10`).test(out) && (usb ? /boot microcontroller.ResetReason.POWER_ON None[\s\S]*boot microcontroller.ResetReason.POWER_ON <TouchAlarm/.test(out)
              : /boot microcontroller.ResetReason.DEEP_SLEEP_ALARM <TouchAlarm/.test(out)),
        `${power}: woken by the TouchAlarm on D10, reset_reason ${usb ? 'kept (POWER_ON)' : 'DEEP_SLEEP_ALARM'}: ${(out.match(/boot .*/g) || []).slice(-1)[0]}`);
    check(led && a1 === 0, `${power}: preserve_dios kept the LED on through the sleep (${led}); A1, not preserved, was reset (${a1})`);
    sim.close();
}
console.log(`== ${failed ? 'FAILED' : 'all passed'} (${failed} failed)`);
process.exit(failed ? 1 : 0);
