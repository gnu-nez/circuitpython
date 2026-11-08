// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/pwm-speaker.mjs — a speaker or piezo driven by PWM (pwmio.PWMOut,
// simpleio.tone(): the MagTag's board.SPEAKER): it beeps at the PWM's
// frequency while the duty cycle is above 0, through the page's sound (the
// audio sink's tone()), and only while the board's speaker is enabled (the
// sink's enabled(): SPEAKER_ENABLE, the page's sound switch).

export class PwmSpeaker {
    constructor(pin) { this.pin = pin; this.frequency = 0; this.duty = 0; this.beeps = []; }
    onPwm(pin, duty, frequency, bus) {
        if (pin !== this.pin) return;
        const was = this.frequency && this.duty;
        this.frequency = frequency; this.duty = duty / 65535;
        if (frequency && duty && (!was || this.beeps[this.beeps.length - 1]?.frequency !== frequency)) {
            this.beeps.push({ frequency, at: Date.now() });
            if (this.beeps.length > 50) this.beeps.shift();
        }
        bus.audio?.tone?.(`pwm${pin}`, frequency, this.duty);
    }
    get sounding() { return Boolean(this.frequency && this.duty); }
}
