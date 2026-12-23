// Test device for t41_pwm_stops.py: what a PWM device on D5 (GPIO5) is told.
const told = [];
export function setup(bus) {
    bus.addPinDevice({ onPwm(pin, duty, frequency) { if (pin === 5) told.push(`${duty} at ${frequency} Hz`); } });
}
export function report() { return [`the device on D5 was told: ${told.join(', then ')}`]; }
