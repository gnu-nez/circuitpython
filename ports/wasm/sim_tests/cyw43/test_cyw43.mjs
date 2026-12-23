// cyw43 (CircuitPython's own binding over shims/cyw43 and port/cyw43.c) on the Pico 2 W, as on the real board:
// board.LED is a CywPin; the PM_* constants are the driver's values (CONST_cyw43_pm_value: PM_STANDARD and
// PM_PERFORMANCE 10555714, PM_AGGRESSIVE 17, PM_DISABLED 16); power management set and read back; the LED as a
// DigitalInOut; PWMOut refusing a CywPin (CircuitPython's message); a GPIO still a Pin.
//   node sim_tests/cyw43/test_cyw43.mjs        (from ports/wasm, the Pico 2 W built)
import { tempDir } from '../tmpdir.mjs';      // (its temporary folders removed when it exits)
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { Simulator } from '../../mcp/simulator.mjs';

let failed = 0;
const check = (ok, what, out) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) { failed++; console.log(out); } };
const drive = await tempDir('cyw43-');
await writeFile(path.join(drive, 'code.py'), `import board, cyw43, digitalio, pwmio
print("type", type(board.LED).__name__, board.LED)
print("pm", cyw43.PM_STANDARD, cyw43.PM_PERFORMANCE, cyw43.PM_AGGRESSIVE, cyw43.PM_DISABLED)
print("default", cyw43.get_power_management() == cyw43.PM_STANDARD)
cyw43.set_power_management(cyw43.PM_DISABLED)
print("set", cyw43.get_power_management() == cyw43.PM_DISABLED)
led = digitalio.DigitalInOut(board.LED)
led.switch_to_output(True)
print("led", led.value)
led.deinit()
try:
    pwmio.PWMOut(board.LED)
except (TypeError, ValueError) as e:
    print("pwm refuses:", type(e).__name__, e)
print("gp15", type(board.GP15).__name__)
print("done")
`);
const sim = new Simulator({ board: 'raspberry_pi_pico2_w', drive });
await sim.start();
sim.runFile('/code.py');
await sim.waitFor({ timeoutMs: 10000, until: () => /\ndone|Error/.test(sim.readConsole({ all: true })) });
const out = sim.readConsole({ all: true });
sim.close();
check(/type CywPin board\.LED/.test(out), 'board.LED is a cyw43.CywPin (the Wi-Fi chip\'s), as on a Pico 2 W', out);
check(/pm 10555714 10555714 17 16/.test(out), 'PM_STANDARD, PM_PERFORMANCE, PM_AGGRESSIVE, PM_DISABLED: the driver\'s values', out);
check(/default True/.test(out) && /set True/.test(out), 'power management: PM_STANDARD at first, then set and read back', out);
check(/led True/.test(out), 'the LED as a DigitalInOut', out);
check(/pwm refuses: TypeError pin must be of type Pin, not CywPin/.test(out), 'PWMOut refuses a CywPin (CircuitPython\'s own message)', out);
check(/gp15 Pin/.test(out), 'a GPIO pin is still a Pin', out);
// The Galactic Unicorn (a Pico W, an RP2040): its CYW43 pins, as the kit's real board definition names them.
const drive2 = await tempDir('cyw43-gu-');
await writeFile(path.join(drive2, 'code.py'), `import board, cyw43, digitalio
print("type", type(board.LED).__name__, type(board.SMPS_MODE).__name__, type(board.VBUS_SENSE).__name__)
print("pm", cyw43.PM_STANDARD)
led = digitalio.DigitalInOut(board.LED)
led.switch_to_output(True)
print("led", led.value)
print("done")
`);
const gu = new Simulator({ board: 'pimoroni_galactic_unicorn', drive: drive2 });
await gu.start();
gu.runFile('/code.py');
await gu.waitFor({ timeoutMs: 10000, until: () => /\ndone|Error/.test(gu.readConsole({ all: true })) });
const out2 = gu.readConsole({ all: true });
gu.close();
check(/type CywPin CywPin CywPin/.test(out2) && /pm 10555714/.test(out2) && /led True/.test(out2), 'the Galactic Unicorn (a Pico W): LED, SMPS_MODE, VBUS_SENSE are CywPins; cyw43 there; the LED a DigitalInOut', out2);
console.log(failed ? `== FAILED (${failed} failed)` : '== all passed (0 failed)');
process.exit(failed ? 1 : 0);
