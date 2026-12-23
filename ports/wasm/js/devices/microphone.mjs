// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/devices/microphone.mjs — a microphone (the CPX's PDM mic) as
// audiobusio.PDMIn records it: unsigned samples around the midpoint, at the
// rate the program asks for.  Its sound is either a tone as loud as `level`
// (0..1: the page's slider, MCP's sensor sound) with a little noise, or, when
// the page feeds it the user's real microphone (feed()), those samples,
// resampled.

export class Microphone {
    constructor({ level = 0.02 } = {}) {
        this.level = level;
        this.ring = null;        // the user's microphone: Float32 samples
        this.ringRate = 48000;
        this.ringWrite = 0;
        this.ringRead = 0;
        this._phase = 0;
        this._seed = 1;
    }

    setLevel(l) { this.level = Math.max(0, Math.min(1, l)); }

    /** Real samples (-1..1) arriving from the page's microphone, at `rate`. */
    feed(samples, rate) {
        if (!this.ring) this.ring = new Float32Array(1 << 16);
        this.ringRate = rate;
        for (const v of samples) { this.ring[this.ringWrite & 0xFFFF] = v; this.ringWrite++; }
        if (this.ringWrite - this.ringRead > 0x8000) this.ringRead = this.ringWrite - 0x8000;   // keep up: drop old audio
    }

    stopFeed() { this.ring = null; this.ringWrite = this.ringRead = 0; }

    record(count, rate, bits) {
        const mid = bits === 16 ? 32768 : 128, out = new (bits === 16 ? Uint16Array : Uint8Array)(count);
        if (this.ring) {
            // The newest audio, resampled to the program's rate.
            const step = this.ringRate / rate, need = Math.ceil(count * step);
            const start = Math.max(this.ringRead, this.ringWrite - need);
            for (let i = 0; i < count; i++) {
                const v = this.ring[Math.floor(start + i * step) & 0xFFFF] || 0;
                out[i] = Math.max(0, Math.min(2 * mid - 1, Math.round(mid + v * (mid - 1))));
            }
            this.ringRead = Math.min(this.ringWrite, start + need);
            return out;
        }
        const amplitude = this.level * (mid - 1);
        for (let i = 0; i < count; i++) {
            this._seed = (this._seed * 1103515245 + 12345) & 0x7FFFFFFF;
            const noise = ((this._seed >> 16) % 7) - 3;
            this._phase += (2 * Math.PI * 440) / rate;                 // a 440 Hz tone
            out[i] = Math.max(0, Math.min(2 * mid - 1, Math.round(mid + amplitude * Math.sin(this._phase) + noise)));
        }
        return out;
    }
}
