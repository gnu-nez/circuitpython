// Test device for t44_analog_out.py: what a device on A0 is told, and what the bus's tap
// (the logic analyzer's source) sees.
const told = [], tapped = [];
let pinA0 = null;
export function setup(bus) {
    bus.addPinDevice({ onAnalogOut(pin, value) { pinA0 = pin; told.push(value); } });
    const tap = bus.tap;
    bus.tap = (e) => { tap?.(e); if (e.kind === 'analog') tapped.push(e.value); };
}
export function report() {
    return [`the device on A0 (GPIO${pinA0}) was told: ${told.join(', ')}`, `the tap saw: ${tapped.join(', ')}`];
}
