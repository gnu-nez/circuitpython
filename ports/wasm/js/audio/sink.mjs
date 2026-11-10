// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/audio/sink.mjs — where a simulated board's audio goes.  _simaudio
// (port/simaudio.c) calls hw.audio_* with PCM samples; an AudioSink keeps
// what's playing (with a frequency estimate, for tests and MCP) and, in a
// browser, plays it through WebAudio.

export class AudioSink {
    /** @param {object} o {context: an AudioContext (browser) or null, enabled: () => bool} */
    constructor({ context = null, enabled = () => true, log = null } = {}) {
        this.context = context;
        this.enabled = enabled;
        this.onLog = log;
        this.playing = new Map();     // id -> {rate, channels, loop, frames, frequency, startedAt, node}
        this.history = [];            // everything played (newest last, up to 50)
        this._next = 1;
    }

    play(samples, rate, bits, channels, signed, loop) {
        const id = this._next++;
        const frames = Math.floor(samples.length / (bits / 8) / channels);
        const mono = new Float32Array(frames);
        const view = new DataView(samples.buffer, samples.byteOffset, samples.byteLength);
        for (let i = 0; i < frames; i++) {
            const at = i * channels * (bits / 8);
            let v;
            if (bits === 16) v = signed ? view.getInt16(at, true) / 32768 : (view.getUint16(at, true) - 32768) / 32768;
            else v = signed ? view.getInt8(at) / 128 : (view.getUint8(at) - 128) / 128;
            mono[i] = v;
        }
        // A frequency estimate from zero crossings (a tone's pitch).
        let crossings = 0;
        for (let i = 1; i < frames; i++) if ((mono[i - 1] < 0) !== (mono[i] < 0)) crossings++;
        if (loop && frames > 1 && (mono[frames - 1] < 0) !== (mono[0] < 0)) crossings++;   // where a looping sample wraps around
        const frequency = frames ? Math.round((crossings / 2) * (rate / frames)) : 0;
        // How loud the sample is: its peak and RMS, as fractions of full scale (a program's own volume).
        let peak = 0, sumSq = 0;
        for (let i = 0; i < frames; i++) { const a = Math.abs(mono[i]); if (a > peak) peak = a; sumSq += mono[i] * mono[i]; }
        const rms = frames ? Math.sqrt(sumSq / frames) : 0;
        const entry = { id, rate, channels, bits, loop: Boolean(loop), frames, frequency, peak, rms, startedAt: Date.now(), node: null };
        this.playing.set(id, entry);
        this.history.push({ rate, frames, loop: entry.loop, frequency, peak: +peak.toFixed(4), rms: +rms.toFixed(4), seconds: +(frames / rate).toFixed(3) });
        if (this.history.length > 50) this.history.shift();
        if (this.onLog) this.onLog(`[audio] play ${frames} samples at ${rate} Hz${loop ? ', looping' : ''}${frequency ? ` (~${frequency} Hz tone)` : ''}`);
        if (this.context && this.enabled()) {
            const ab = this.context.createBuffer(1, Math.max(1, frames), Math.min(Math.max(rate, 3000), 768000));
            ab.copyToChannel(mono, 0);
            const node = this.context.createBufferSource();
            node.buffer = ab;
            node.loop = Boolean(loop);
            node.connect(this._out());
            node.start();
            node.onended = () => { if (!entry.loop) this.playing.delete(id); };
            entry.node = node;
        } else if (!loop) {
            setTimeout(() => this.playing.delete(id), (frames / rate) * 1000);
        }
        return id;
    }

    /** A whole encoded file (MP3): decoded and played by WebAudio in a browser; recorded elsewhere. */
    playEncoded(bytes, kind, loop, ms) {
        const id = this._next++;
        const entry = { id, kind: kind === 0 ? 'mp3' : String(kind), bytes: bytes.length, loop: Boolean(loop), seconds: +(ms / 1000).toFixed(3),
            frequency: 0, startedAt: Date.now(), node: null, decoded: null };
        this.playing.set(id, entry);
        this.history.push({ kind: entry.kind, bytes: entry.bytes, loop: entry.loop, seconds: entry.seconds });
        if (this.history.length > 50) this.history.shift();
        if (this.onLog) this.onLog(`[audio] play ${entry.kind} (${bytes.length} bytes, ${entry.seconds} s)${loop ? ', looping' : ''}`);
        if (this.context && this.enabled()) {
            this.context.decodeAudioData(bytes.slice().buffer).then((ab) => {
                if (!this.playing.has(id)) return;
                entry.decoded = +ab.duration.toFixed(3);
                this.history[this.history.length - 1].decoded = entry.decoded;
                const node = this.context.createBufferSource();
                node.buffer = ab; node.loop = entry.loop;
                node.connect(this._out());
                node.start();
                node.onended = () => { if (!entry.loop) this.playing.delete(id); };
                entry.node = node;
            }, (e) => { entry.decoded = false; this.history[this.history.length - 1].decoded = false; if (this.onLog) this.onLog(`[audio] couldn't decode the ${entry.kind}: ${e.message}`); });
        } else if (!loop) {
            setTimeout(() => this.playing.delete(id), ms);
        }
        return id;
    }

    /** A steady tone (a PWM output on a speaker or piezo): frequency in Hz and duty 0..1;
     *  frequency or duty 0 stops it.  key: the pin's.  A square wave, as PWM is. */
    tone(key, frequency, duty) {
        this.tones ??= new Map();
        const t = this.tones.get(key);
        if (!(frequency > 0 && duty > 0)) {
            if (t) { try { t.osc?.stop(); } catch { /* already stopped */ } this.tones.delete(key); }
            return;
        }
        if (!t || t.frequency !== frequency) {
            this.history.push({ tone: true, frequency: Math.round(frequency), duty: +duty.toFixed(3) });
            if (this.history.length > 50) this.history.shift();
            this.onLog?.(`[audio] tone ${Math.round(frequency)} Hz`);
        }
        if (t) {
            t.frequency = frequency;
            if (t.osc) t.osc.frequency.value = frequency;
            return;
        }
        const entry = { frequency, osc: null };
        if (this.context && this.enabled()) {
            const osc = this.context.createOscillator();
            osc.type = 'square';
            osc.frequency.value = frequency;
            const g = this.context.createGain();
            g.gain.value = 0.3 * Math.min(duty, 1 - duty);          // loudest at 50%
            osc.connect(g); g.connect(this._out());
            osc.start();
            entry.osc = osc;
        }
        this.tones.set(key, entry);
    }

    /** Where sounds go: a gain node (the volume) before the speakers. */
    _out() {
        if (!this._gain || this._gain.context !== this.context) {
            this._gain = this.context.createGain();
            this._gain.gain.value = this.volume ?? 0.8;
            this._gain.connect(this.context.destination);
        }
        return this._gain;
    }

    /** The page's volume, 0..1, for everything playing and what plays next. */
    setVolume(v) {
        this.volume = Math.max(0, Math.min(1, v));
        if (this._gain) this._gain.gain.value = this.volume;
    }

    stop(id) {
        const e = this.playing.get(id);
        if (!e) return;
        try { e.node?.stop(); } catch { /* already stopped */ }
        this.playing.delete(id);
    }

    pause(id, paused) {
        const e = this.playing.get(id);
        if (!e || !this.context) return;
        if (paused) this.context.suspend(); else this.context.resume();
    }

    /** What's playing now (for MCP state and tests). */
    status() {
        return { playing: [...this.playing.values()].map(({ rate, frames, loop, frequency, peak, rms }) =>
            ({ rate, frames, loop, frequency, peak: peak === undefined ? undefined : +peak.toFixed(4), rms: rms === undefined ? undefined : +rms.toFixed(4) })),
            last: this.history[this.history.length - 1] || null, speaker_volume: this.volume ?? 0.8 };
    }

    imports(bus) {
        return {
            audio_play: (ptr, len, rate, bits, channels, signed, loop) =>
                this.play(bus._bytes(ptr, len).slice(), rate, bits, channels, signed, loop),
            audio_play_encoded: (ptr, len, kind, loop, ms) => this.playEncoded(bus._bytes(ptr, len).slice(), kind, loop, ms),
            audio_stop: (id) => { this.stop(id); return 0; },
            audio_pause: (id, paused) => { this.pause(id, paused); return 0; },
        };
    }
}
