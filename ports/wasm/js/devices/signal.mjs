// Signals between pins, for countio and frequencyio (js/bus.mjs: edges).
//   Jumper(from, to): a wire from one board pin to another: the levels the board drives on from, and a PWM
//     output's square wave (its frequency and duty), reach to (as a board input).
//   SignalGenerator(out, { frequency, duty, on }): a square wave on a board pin, its frequency and duty set
//     from the page or MCP.

export class Jumper {
    constructor(from, to) { this.from = from; this.to = to; this.pin = from; }
    attach(bus) { this.bus = bus; }
    onPinChanged(pin, value, bus, released) {
        if (pin !== this.from) return;
        if (released) { bus.driven.delete(this.to); return; }
        bus.setPeriodic(this.to, 0, 0);            // (a wave carried before stops)
        bus.drivePin(this.to, value);
    }
    onPwm(pin, duty, frequency, bus) {
        if (pin === this.from) bus.setPeriodic(this.to, frequency, duty);
    }
    onAnalogOut(pin, value, bus) {        // (a DAC's level on from reaches to's analog input)
        if (pin === this.from) bus.driveAnalog(this.to, value);
    }
}

export class SignalGenerator {
    constructor(out, { frequency = 1000, duty = 32768, on = true } = {}) {
        this.pin = out; this.frequency = frequency; this.duty = duty; this.on = on;
    }
    attach(bus) { this.bus = bus; this.apply(); }
    apply() { this.bus?.setPeriodic(this.pin, this.on ? this.frequency : 0, this.on ? this.duty : 0); }
    set(fields) { Object.assign(this, fields); this.apply(); }
}

// AnalogSignal(pin, { shape, frequency, amplitude, offset }): an analog signal on a board pin (js/bus.mjs:
// setAnalogWave): a sine, triangle, square or a steady level, for analogio and analogbufio.
export class AnalogSignal {
    constructor(pin, { shape = 'sine', frequency = 100, amplitude = 1, offset = 0.5 } = {}) {
        this.pin = pin; this.shape = shape; this.frequency = frequency; this.amplitude = amplitude; this.offset = offset;
    }
    attach(bus) { this.bus = bus; this.apply(); }
    apply() { this.bus?.setAnalogWave(this.pin, { shape: this.shape, frequency: this.frequency, amplitude: this.amplitude, offset: this.offset }); }
    set(fields) { Object.assign(this, fields); this.apply(); }
}
