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

    /** PCM bytes (8 or 16 bits, signed or not, interleaved channels) as mono floats, the first channel's. */
    static toMono(samples, bits, channels, signed) {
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
        return mono;
    }

    /** A frequency estimate from zero crossings (a tone's pitch), and how loud: peak and RMS, as fractions of
     *  full scale (a program's own volume). */
    static analyse(mono, rate, loop = false) {
        const frames = mono.length;
        let crossings = 0, first = -1, last = -1;
        for (let i = 1; i < frames; i++) {
            if ((mono[i - 1] < 0) !== (mono[i] < 0)) { crossings++; if (first < 0) first = i; last = i; }
        }
        // Between the first and the last crossing (exact for a periodic sound whatever the window: a stream seldom
        // ends on a cycle's boundary); a sample with fewer crossings (one looping cycle) over all its frames.
        let frequency;
        if (crossings >= 3 && last > first) frequency = Math.round(((crossings - 1) / 2) * (rate / (last - first)));
        else {
            if (loop && frames > 1 && (mono[frames - 1] < 0) !== (mono[0] < 0)) crossings++;   // where a looping sample wraps around
            frequency = frames ? Math.round((crossings / 2) * (rate / frames)) : 0;
        }
        let peak = 0, sumSq = 0;
        for (let i = 0; i < frames; i++) { const a = Math.abs(mono[i]); if (a > peak) peak = a; sumSq += mono[i] * mono[i]; }
        return { frequency, peak, rms: frames ? Math.sqrt(sumSq / frames) : 0 };
    }

    play(samples, rate, bits, channels, signed, loop) {
        const id = this._next++;
        const mono = AudioSink.toMono(samples, bits, channels, signed);
        const frames = mono.length;
        const { frequency, peak, rms } = AudioSink.analyse(mono, rate, loop);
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

    // ── Streams: CircuitPython's own audio outputs (common-hal/audioio, audiopwmio, audiobusio) pull their samples
    // buffer by buffer, as a board's DMA does, and send each here as it's played (port/audio_stream.c).  A stream's
    // chunks play back to back in a browser; its analysis (frequency, peak, RMS) is over its first two seconds, and
    // it joins the history, as a played sample does, when it closes.

    streamOpen(rate, bits, channels, signed, loop) {
        const id = this._next++;
        const entry = { id, stream: true, rate, channels, bits, signed: Boolean(signed), loop: Boolean(loop), frames: 0,
            window: [], windowFrames: 0, startedAt: Date.now(), nextTime: 0, sources: new Set(), frequency: 0, peak: 0, rms: 0,
            audible: this.enabled() };    // (heard or not as at its start: the board's speaker pin then, as play() takes it)
        // (Its history entry from the start, as a played sample's, kept up to date as it plays: status().last and
        // what reads a playing sound's pitch see it while it plays, not only once it ends.)
        entry.hist = { rate, frames: 0, loop: entry.loop, frequency: 0, peak: 0, rms: 0, seconds: 0, stream: true };
        this.history.push(entry.hist);
        if (this.history.length > 50) this.history.shift();
        this.playing.set(id, entry);
        if (this.onLog) this.onLog(`[audio] stream at ${rate} Hz${loop ? ', looping' : ''}`);
        return id;
    }

    // Where a stream comes out (port/audio_stream.h): its output's pin, or 'dvi'.  A board whose sound goes through
    // a part (the Fruit Jam's I2S, through its DAC) gives routeGain(route): how loud the page plays that route now
    // (0 silent), or null to leave it to enabled().
    streamRoute(id, route) {
        const e = this.playing.get(id);
        if (!e || !e.stream) return;
        e.route = route === 255 ? 'dvi' : route - 1;
        e.hist.route = e.route;
    }

    _routeGain(e) {
        return e.route !== undefined && this.routeGain ? this.routeGain(e.route) : null;
    }

    /** gain: how loud to play this chunk (the worker's routeGain, as it was when the chunk was made), else the route's. */
    streamWrite(id, bytes, gain = undefined) {
        const e = this.playing.get(id);
        if (!e || !e.stream) return;
        const g = gain !== undefined ? gain : this._routeGain(e);
        if (g !== null && g !== undefined) e.hist.gain = +g.toFixed(4);
        const mono = AudioSink.toMono(bytes, e.bits, e.channels, e.signed);
        e.frames += mono.length;
        if (e.windowFrames < e.rate * 2) {
            e.window.push(mono); e.windowFrames += mono.length;
            Object.assign(e, this._streamAnalysis(e));
        }
        this._streamHistory(e);
        const heard = g === null || g === undefined ? e.audible && this.enabled() : g > 0 && this.enabled();
        if (this.context && heard && mono.length) {
            // (A copy at the route's gain: the window keeps the program's own samples, for the analysis.)
            const out = g === null || g === undefined || g === 1 ? mono : mono.map((v) => v * g);
            const ab = this.context.createBuffer(1, out.length, Math.min(Math.max(e.rate, 3000), 768000));
            ab.copyToChannel(out, 0);
            const node = this.context.createBufferSource();
            node.buffer = ab;
            node.connect(this._out());
            const at = Math.max(e.nextTime, this.context.currentTime + 0.05);
            node.start(at);
            e.nextTime = at + mono.length / e.rate;
            e.sources.add(node);
            node.onended = () => e.sources.delete(node);
        }
    }

    _streamHistory(e, stopped = false) {
        Object.assign(e.hist, { frames: e.frames, seconds: +(e.frames / e.rate).toFixed(3), frequency: e.frequency,
            peak: +e.peak.toFixed(4), rms: +e.rms.toFixed(4) }, stopped ? { stopped: true } : {});
    }

    _streamAnalysis(e) {
        const all = new Float32Array(e.windowFrames);
        let at = 0;
        for (const m of e.window) { all.set(m, at); at += m.length; }
        return AudioSink.analyse(all, e.rate);
    }

    streamClose(id) {
        const e = this.playing.get(id);
        if (!e || !e.stream) return;
        Object.assign(e, this._streamAnalysis(e));
        this._streamHistory(e);
        if (this.onLog) this.onLog(`[audio] stream ended: ${e.frames} samples at ${e.rate} Hz${e.frequency ? ` (~${e.frequency} Hz)` : ''}`);
        const left = this.context ? Math.max(0, e.nextTime - this.context.currentTime) * 1000 : 0;
        if (left > 0) setTimeout(() => this.playing.delete(id), left); else this.playing.delete(id);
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
        if (e.sources) for (const n of e.sources) { try { n.stop(); } catch { /* already stopped */ } }
        if (e.stream) {          // (a stopped stream's history entry: what it played, marked stopped)
            Object.assign(e, this._streamAnalysis(e));
            this._streamHistory(e, true);
        }
        this.playing.delete(id);
    }

    pause(id, paused) {
        const e = this.playing.get(id);
        if (!e || !this.context) return;
        (paused ? this.context.suspend() : this.context.resume()).catch(() => {});   // (rejected when the page goes)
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
            audio_stream_open: (rate, bits, channels, signed, loop) => this.streamOpen(rate, bits, channels, signed, loop),
            audio_stream_write: (id, ptr, len) => { this.streamWrite(id, bus._bytes(ptr, len).slice()); return 0; },
            audio_stream_close: (id) => { this.streamClose(id); return 0; },
            audio_stream_route: (id, route) => { this.streamRoute(id, route); return 0; },
            audio_pause: (id, paused) => { this.pause(id, paused); return 0; },
        };
    }
}
