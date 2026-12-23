// Test devices for t36_neopixel_long_strip.py: a 100-pixel strip on NEOPIXEL (GPIO20), and a
// record of each write's bytes as they arrived on the pin.
import { NeoPixelStrip } from '../js/devices/neopixel.mjs';

const strip = new NeoPixelStrip(20, 100);
const writes = [];
const recorder = { dataPin: 20, pixelData(bytes) { writes.push({ bytes: bytes.slice(), pixel99: strip.shown()[99] }); } };

export function setup(bus) {
    bus.addPinDevice(strip);        // first, so the recorder sees the strip after each write
    bus.addPinDevice(recorder);
}

export function report() {
    return writes.map((w) => `the strip got ${w.bytes.length} bytes, ending ${[...w.bytes.slice(-4)].join(' ')}; pixel 99 shows ${JSON.stringify(w.pixel99)}`);
}
