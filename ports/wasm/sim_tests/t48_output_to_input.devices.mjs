// Devices for t48_output_to_input.py (the generic board): an LED on D8 (GPIO8), a device that
// drove D9 (GPIO9) high once, before the program (an interrupt line), a touch pad on D10
// (GPIO10), nothing on D11.  The report says whether the LED was lit at each of the program's
// marks (it sleeps a frame after each).
import { LED } from '../js/devices/led.mjs';
import { TouchPad } from '../js/devices/touchpad.mjs';

const led = new LED(8);
const pad = new TouchPad(10);
const seen = [];

export function setup(bus) {
    bus.addPinDevice(led);
    bus.addReadListener(bus.addPinDevice(pad));
    bus.drivePin(9, 1);
}

export function onOutput(text) {
    for (const line of text.split('\n')) {
        if (/^D8 /.test(line)) seen.push(`${line.split(':')[0]}: the LED ${led.on ? 'lit' : 'dark'}`);
        if (/^touch the pad/.test(line)) pad.touch(true);
    }
}

export function report() {
    return seen;
}
