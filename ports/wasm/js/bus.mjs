import { CanNode } from './devices/can_bus.mjs';
import { EspNowStation } from './devices/espnow_air.mjs';
import { dviPixelOf } from './devices/dvi_monitor.mjs';
// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/bus.mjs — the JS side of the hardware bus (C side: port/hw_imports.h).
//
// C emulates the microcontroller; everything outside it (sensors, displays,
// buttons) is a JS device model attached here.  The boundary is the pins and
// the bus wires:
//
//   pins  /hal/gpio slots in WASM memory.  Devices read MCU outputs
//         (readPin) and drive MCU inputs (drivePin).  C output changes arrive
//         through ffi.notify -> onPinChanged, synchronously.
//   I2C   hw.i2c_transfer -> the device registered at that address:
//           device.i2cTransfer(out: Uint8Array, inLen) -> Uint8Array | null
//         null means the address wasn't acknowledged (ENODEV).
//   SPI   hw.spi_transfer -> the device whose csPin is driven low:
//           device.spiTransfer(out: Uint8Array | null, len, fill) -> Uint8Array | void
//
//   NeoPixels  hw.pixels -> devices with dataPin === pin:
//           device.pixelData(bytes)
//   analog   /hal/analog slots: devices set MCU analog inputs (driveAnalog).
//   DAC      hw.analog_out -> devices with onAnalogOut(pin, value) (analogio.AnalogOut).
//
// Devices may also implement onPinChanged(pin, value, bus, released), tick(nowMs)
// (called once per frame by the host) and attach(bus).  released: the MCU has
// stopped driving the pin (an output became an input, or was reset), and value
// is what it reads now.
//
// A pin the MCU doesn't drive reads what a device drives it at (drivePin, which
// the bus remembers), else its pull, else the level it had (port: DigitalInOut.c).
// Older register-file devices (js/hardware.mjs I2CDevice: registers,
// onWrite, onRead) are adapted automatically.

import { transformDirectives, decodeCall } from './analyzer/directives.mjs';

const GPIO_SLOT_SIZE = 12;
const GPIO_VALUE = 2;
const GPIO_FLAGS = 5;
const GPIO_LATCHED = 7;
const GF_JS_WROTE = 0x01;
const NOTIFY_PIN_CHANGED = 1;      // C wrote a pin (data: 1 when the MCU stopped driving it)
const NOTIFY_PIN_INPUT = 2;        // C made a pin an input or changed its pull (port/constants.h)
const NOTIFY_RELEASED = 1;

const MP_ENODEV = 19;

// hw.net_* without a network bridge attached: the network isn't there.
const NO_NETWORK = {
    net_enabled: () => 0, net_resolve: () => 0, net_result: () => -23, net_open: () => 0, net_mdns: () => -23,
    net_state: () => -23, net_send: () => -23, net_recv: () => -23, net_close: () => 0,
    net_listen: () => -23, net_accept: () => -23, net_reset: () => 0,
};

// hw.audio_* without an audio sink: the sound goes nowhere.
const NO_AUDIO = { audio_play: () => 0, audio_play_encoded: () => 0, audio_stop: () => 0, audio_pause: () => 0,
    audio_stream_open: () => 0, audio_stream_write: () => 0, audio_stream_close: () => 0, audio_stream_route: () => 0 };

export class HardwareBus {
    constructor() {
        this._memory = null;
        this._gpioPtr = 0;
        this._gpioSize = 0;
        this.i2cDevices = new Map();     // address -> device
        this.oneWire = new Map();        // pin -> the devices on that OneWire line (addOneWire)
        this.spiDevices = [];            // devices with csPin (and optional clockPin)
        this.pinDevices = [];            // devices that want onPinChanged
        this.tickers = [];               // devices that want tick(nowMs) once per frame
        this.pixelDevices = [];          // devices with dataPin and pixelData()
        this.readListeners = [];         // devices with onPinRead(pin)
        this.driven = new Map();         // pin -> the level a device drives it at (drivePin)
        this._wire = new Map();          // pin -> its last level the tap reported (out or in)
        this._edges = new Map();         // pin -> { rise, fall }: the edges it has had (countio, frequencyio)
        this._riseTimes = new Map();     // pin -> the times (ms) of its last rising edges (FrequencyIn)
        this._periodic = new Map();      // pin -> { f, p, t0 }: a square wave on it (setPeriodic), its edges computed
        this._analogWaves = new Map();   // pin -> { shape, frequency, amplitude, offset, t0 }: an analog signal (analogbufio)
        this._i2cTargets = new Map();    // id -> the board as an I2C target (i2ctarget): { scl, sda, addresses, queue, cur }
        this._i2cTargetNext = 1;
        this._spiTargets = new Map();    // id -> the board as an SPI target (spitarget): { sck, mosi, miso, ss, loaded, queue, finished }
        this.pulseDevices = [];          // devices with takePulses(pin, max) / onPulses(pin, list) (IR)
        this.parallelDevices = [];       // display controllers on a parallel bus (onParallel)
        this.pioDevices = [];            // devices fed by rp2pio state machines (onPio)
        this.micDevices = [];            // microphones (record)
        this.hostHandlers = {};          // _simhost channels: name -> (bytes, bus) => bytes | string
        this.uarts = new Map();          // UART port -> { tx, rx, baud, rxq }
        this.uartDevices = [];           // devices on UARTs (onUartWrite / onUartOpen / onUartBaudrate)
        this.pwmDevices = [];            // devices listening to PWM outputs (onPwm)
        this.analogOutDevices = [];      // devices listening to DAC outputs (onAnalogOut)
        this.i2cBuses = new Map();       // SCL pin -> { sda, frequency } (hw.i2c_bus)
        this.spiBuses = new Map();       // clock pin -> { mosi, miso, baudrate, polarity, phase, bits } (hw.spi_bus)
        this.parallelBuses = new Map();  // data0 pin -> { command, cs, write, read, frequency } (hw.parallel_bus)
        // The logic analyzer's tap (js/analyzer/recorder.mjs): when set, every event goes to it
        // as { kind, ... }: pin levels (out: the MCU's; in: a device's), I2C and SPI
        // transactions, NeoPixel data, PWM settings, UART bytes, analog levels.
        this.tap = null;
        // The logic analyzer's directives in comments (js/analyzer/directives.mjs): code.py's
        // source passes through sourceFilter before it's compiled; each directive reached, and the
        // warnings about ones that couldn't be placed, go to onLogic (set by whoever has the
        // analyzer: the page, the worker, MCP), as { line, cmd, ch?, arg } or { cmd: 'warnings', ... }.
        this.sourceFilter = (path, src) => {
            const r = transformDirectives(src, path);
            if (r.warnings.length) this.onLogic?.({ cmd: 'warnings', path, warnings: r.warnings });
            return r.changed ? r.source : null;
        };
        this.onLogic = null;
        this.network = null;             // a NetworkBridge (attachNetwork), or none
        this._analogPtr = 0;
        this._analogSize = 0;
        this.i2cFallback = null;         // (address) -> device | null
        this.log = null;                 // optional (msg) => void, for tracing
        // Transfers so far, by kind (for activity indicators in a UI).
        this.activity = { i2c: 0, spi: 0, pixels: 0, lastI2C: null, lastSPI: null };
    }

    // ── setup ──

    setMemory(memory) { this._memory = memory; }
    setExports(exports) { this._exports = exports; }

    // usb_audio's host computer (port/usb_audio_sim.c): listen() opens the board's microphone stream (its frames kept as
    // they arrive, samples() as 16-bit signed numbers), stop() closes it; play(pcm) opens the speaker's and feeds it
    // little-endian 16-bit PCM (an Int16Array or bytes); sampleRate() asks the board for its clock's current rate (UAC2
    // GET CUR, answered by CircuitPython's own request handler), or -1 before it has enumerated.
    // usb_video's host computer (port/usb_video_sim.c): open(intervalMs) commits that frame interval and starts the stream,
    // close() stops it; frame() the last frame as the board sent it (YUYV 4:2:2), received() how many; state() the
    // firmware's view (streaming, the frame's width and height from the descriptors, frames taken); rgb(x, y) a pixel of the
    // last frame decoded from YUYV as a viewer would (BT.601).
    // usb_cdc.data's host computer (port/usb_cdc_sim.c): open() a terminal program opening the port (DTR: the board's
    // usb_cdc.data.connected), close(); write(bytes or text) what it sends; received() and text() what the board wrote;
    // state() {console, data, dtr} from the firmware.
    usbCdcHost() {
        if (!this.usbCdc) {
            const h = this.usbCdc = { received: [], outbox: [], dtr: false };
            h.api = {
                open: () => { h.dtr = true; },
                close: () => { h.dtr = false; },
                write: (data) => { h.outbox.push(...(typeof data === 'string' ? new TextEncoder().encode(data) : data)); },
                received: () => Uint8Array.from(h.received),
                text: () => new TextDecoder().decode(Uint8Array.from(h.received)),
                clear: () => { h.received = []; },
                state: () => {
                    const ex = this._exports;
                    if (!ex?.usb_cdc_host_state) return null;
                    const f = ex.usb_cdc_host_state(0);
                    return { console: !!(f & 1), data: !!(f & 2), dtr: !!(f & 4) };
                },
            };
        }
        return this.usbCdc.api;
    }

    // usb_midi's host computer (port/usb_midi_sim.c): packets() the USB-MIDI event packets the board sent ({bytes, t});
    // messages() them as MIDI messages, by each packet's code index number (USB MIDI 1.0's table: how many of its three
    // bytes are MIDI), SysEx pieces joined; send(bytes) MIDI messages to the board, as USB-MIDI packets on cable 0 (a
    // channel message's code index its status's high nibble; SysEx in 3-byte pieces, its end by how many are left).
    usbMidiHost() {
        if (!this.usbMidi) {
            const h = this.usbMidi = { packets: [], outbox: [] };
            const LEN = [0, 0, 2, 3, 3, 1, 2, 3, 3, 3, 3, 3, 2, 2, 3, 1];      // bytes by code index number (0, 1: none here)
            h.api = {
                packets: () => h.packets,
                clear: () => { h.packets = []; },
                messages: () => {
                    const out = [];
                    let sysex = null;
                    for (const { bytes } of h.packets) {
                        const cin = bytes[0] & 0x0f;
                        const data = [...bytes.subarray(1, 1 + LEN[cin])];
                        if (cin === 0x4) { sysex = (sysex || []).concat(data); continue; }
                        if (cin >= 0x5 && cin <= 0x7 && sysex) { out.push(sysex.concat(data)); sysex = null; continue; }
                        if (LEN[cin]) out.push(data);
                    }
                    return out;
                },
                send: (bytes) => {
                    const b = [...bytes];
                    for (let i = 0; i < b.length;) {
                        const st = b[i];
                        if (st === 0xf0) {
                            let j = i;
                            while (j < b.length && b[j] !== 0xf7) j++;
                            const sx = b.slice(i, j + 1);
                            for (let k = 0; k < sx.length; k += 3) {
                                const piece = sx.slice(k, k + 3);
                                const last = k + 3 >= sx.length;
                                const cin = last ? (piece.length === 1 ? 0x5 : piece.length === 2 ? 0x6 : 0x7) : 0x4;
                                h.outbox.push(Uint8Array.from([cin, ...piece, 0, 0, 0].slice(0, 4)));
                            }
                            i = j + 1;
                        } else {
                            const hi = st >> 4;
                            const n = (hi === 0xc || hi === 0xd) ? 2 : 3;
                            h.outbox.push(Uint8Array.from([hi & 0x0f, ...b.slice(i, i + n), 0, 0].slice(0, 4)));
                            i += n;
                        }
                    }
                },
                state: () => {
                    const ex = this._exports;
                    return ex?.usb_midi_host_state ? { interface: ex.usb_midi_host_state(0) - 1 } : null;
                },
            };
        }
        return this.usbMidi.api;
    }

    // usb_hid's host computer (port/usb_hid_sim.c): reports() what the board sent ({instance, reportId, bytes, t});
    // keys(reportId) a keyboard's reports (CircuitPython's default keyboard: report 1, [modifiers, 0, six keycodes]) as
    // the keys pressed, and text() as typed with a US layout (HID usage tables 0x04-0x38; shift from modifiers 0x02 or
    // 0x20), a key counted on the report that first holds it; output(instance, reportId, bytes) an output report for the
    // board (CircuitPython's keyboard's LEDs: report 1, a byte: 1 Num, 2 Caps, 4 Scroll Lock); reportDescriptor(i) an
    // interface's report descriptor, read as a host reads it; state() {interfaces, reports} from the firmware.
    usbHidHost() {
        if (!this.usbHid) {
            const h = this.usbHid = { reports: [], outbox: [] };
            const US = 'abcdefghijklmnopqrstuvwxyz1234567890\n\x1b\b\t -=[]\\#;\'`,./';
            const SH = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ!@#$%^&*()\n\x1b\b\t _+{}|~:"~<>?';
            h.api = {
                reports: () => h.reports,
                clear: () => { h.reports = []; },
                output: (instance, reportId, bytes) => { h.outbox.push({ instance, reportId, bytes: Uint8Array.from(bytes) }); },
                keys: (reportId = 1) => {
                    const out = [];
                    let held = new Set();
                    for (const r of h.reports.filter((x) => x.reportId === reportId && x.bytes.length >= 8)) {
                        const now = new Set([...r.bytes.subarray(2, 8)].filter((k) => k));
                        for (const k of now) if (!held.has(k)) out.push({ key: k, mod: r.bytes[0] });
                        held = now;
                    }
                    return out;
                },
                text: (reportId = 1) => h.api.keys(reportId).map(({ key, mod }) => {
                    const i = key - 0x04;
                    if (i < 0 || i >= US.length) return '';
                    return (mod & 0x22) ? SH[i] : US[i];
                }).join(''),
                reportDescriptor: (instance = 0) => {
                    const ex = this._exports;
                    if (!ex?.usb_hid_host_report_descriptor || !ex.malloc) return null;
                    const p = ex.malloc(512);
                    const n = ex.usb_hid_host_report_descriptor(instance, p, 512);
                    const d = this._bytes(p, n).slice();
                    ex.free?.(p);
                    return d;
                },
                state: () => {
                    const ex = this._exports;
                    return ex?.usb_hid_host_state ? { interfaces: ex.usb_hid_host_state(0) } : null;
                },
            };
        }
        return this.usbHid.api;
    }

    usbVideoHost() {
        if (!this.usbVideo) {
            const v = this.usbVideo = { open: false, intervalMs: 100, last: null, received: 0 };
            v.api = {
                open: (intervalMs = 100) => { v.intervalMs = intervalMs; v.open = true; },
                close: () => { v.open = false; },
                frame: () => v.last,
                received: () => v.received,
                state: () => {
                    const ex = this._exports;
                    if (!ex?.usb_video_host_state) return null;
                    const sp = ex.usb_video_host_state(0, 0) >>> 0;
                    return { streaming: !!(sp & 1), itf: ((sp >> 8) & 0xff) - 1, width: sp >>> 16 };
                },
                rgb: (x, y, width) => {
                    const f = v.last;
                    if (!f) return null;
                    const i = (y * width + (x & ~1)) * 2;
                    const Y = f[i + ((x & 1) ? 2 : 0)], U = f[i + 1] - 128, V = f[i + 3] - 128;
                    const c = (n) => Math.max(0, Math.min(255, Math.round(n)));
                    return [c(Y + 1.402 * V), c(Y - 0.344136 * U - 0.714136 * V), c(Y + 1.772 * U)];
                },
            };
        }
        return this.usbVideo.api;
    }

    usbAudioHost() {
        if (!this.usbAudio) {
            const a = this.usbAudio = { listen: false, play: false, mic: [], micBytes: 0, speaker: null, speakerPos: 0 };
            a.api = {
                listen: () => { a.listen = true; },
                stop: () => { a.listen = false; },
                // Mono PCM (an Int16Array) goes to every channel the speaker's descriptors give it, as a computer plays
                // mono to a stereo device; bytes are sent as they are.
                play: (pcm) => {
                    const n = a.api.state().spkChannels || 1;
                    if (pcm instanceof Int16Array && n > 1) {
                        const wide = new Int16Array(pcm.length * n);
                        for (let i = 0; i < pcm.length; i++) for (let c = 0; c < n; c++) wide[i * n + c] = pcm[i];
                        pcm = wide;
                    }
                    a.speaker = pcm instanceof Uint8Array ? pcm : new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
                    a.speakerPos = 0;
                    a.play = true;
                },
                stopPlaying: () => { a.play = false; },
                bytes: () => a.micBytes,
                // One channel of what the microphone sent (interleaved as the descriptors' channel count says), or all of it.
                samples: (channel = 0) => {
                    const all = new Uint8Array(a.micBytes);
                    let o = 0;
                    for (const c of a.mic) { all.set(c, o); o += c.length; }
                    const pcm = new Int16Array(all.buffer, 0, all.length >> 1);
                    const n = a.api.state().micChannels || 1;
                    if (channel === 'all' || n === 1) return pcm;
                    const one = new Int16Array(Math.floor(pcm.length / n));
                    for (let i = 0; i < one.length; i++) one[i] = pcm[i * n + channel];
                    return one;
                },
                clear: () => { a.mic = []; a.micBytes = 0; },
                sampleRate: () => this._exports?.usb_audio_host_sample_rate ? this._exports.usb_audio_host_sample_rate() : -1,
                state: () => {
                    const v = this._exports?.usb_audio_host_state ? this._exports.usb_audio_host_state(0) >>> 0 : 0;
                    return { enumerated: !!(v & 1), micOpen: !!(v & 2), spkOpen: !!(v & 4), micItf: ((v >> 8) & 0xff) - 1, spkItf: ((v >> 16) & 0xff) - 1,
                             micChannels: (v >>> 24) & 0xf, spkChannels: (v >>> 28) & 0xf };
                },
            };
        }
        return this.usbAudio.api;
    }

    attachGpio(ptr, size) {
        this._gpioPtr = ptr;
        this._gpioSize = size;
    }

    attachAnalog(ptr, size) {
        this._analogPtr = ptr;
        this._analogSize = size;
    }

    /** Attach the regions the C side registers (memfs.register paths). */
    attachRegion(path, ptr, size) {
        if (path === '/hal/gpio') this.attachGpio(ptr, size);
        else if (path === '/hal/analog') this.attachAnalog(ptr, size);
    }

    /** Set the 16-bit value an MCU analog input reads (0..65535). */
    driveAnalog(pin, value) {
        const off = pin * 4;
        if (!this._analogPtr || off + 4 > this._analogSize) return;
        const v = Math.max(0, Math.min(65535, Math.round(value)));
        const s = new Uint8Array(this._memory.buffer, this._analogPtr + off, 4);
        s[2] = v & 0xFF;
        s[3] = v >> 8;
        if (this.tap && this._analogLast?.[pin] !== v) {
            (this._analogLast ||= {})[pin] = v;
            this.tap({ kind: 'analog', pin, value: v });
        }
    }

    /** An I2C device at `address`; with {bus: sclPin} only on the bus with that SCL pin
     *  (boards with an internal and an external bus, like the Circuit Playground). */
    addI2C(address, device, { bus = null } = {}) {
        this.i2cDevices.set(bus === null ? address : `${bus}:${address}`, device);
        this._attach(device);
        return device;
    }

    /** A device on a OneWire line (common-hal/onewireio): it has reset() -> present, readBit() ->
     *  0 or 1, writeBit(bit); several share a line. */
    addOneWire(pin, device) {
        if (!this.oneWire.has(pin)) this.oneWire.set(pin, []);
        this.oneWire.get(pin).push(device);
        this._attach(device);
        return device;
    }

    // hw.net_* that use whatever bridge is attached when they're called.
    _networkImports() {
        const out = {};
        for (const name of Object.keys(NO_NETWORK)) {
            out[name] = (...args) => {
                if (!this.network) return NO_NETWORK[name](...args);
                if (this._netFor !== this.network) { this._netFor = this.network; this._net = this.network.imports(this); }
                return this._net[name](...args);
            };
        }
        return out;
    }

    _audioImports() {
        const out = {};
        for (const name of Object.keys(NO_AUDIO)) {
            out[name] = (...args) => {
                if (!this.audio) return NO_AUDIO[name](...args);
                if (this._audioFor !== this.audio) { this._audioFor = this.audio; this._aud = this.audio.imports(this); }
                return this._aud[name](...args);
            };
        }
        return out;
    }

    /** A note for the user from the simulated hardware (e.g. a part auto-attached); hosts set onAnnounce. */
    announce(text) { if (this.onAnnounce) this.onAnnounce(text); else console.log(text); }

    /** Where the board's sound goes (js/audio/sink.mjs); any time. */
    attachAudio(sink) {
        this.audio = sink;
        return sink;
    }

    /** Give the board a way to the network (js/net/bridge.mjs); any time. */
    attachNetwork(bridge) {
        this.network = bridge;
        return bridge;
    }

    /** Devices told about each input read (onPinRead(pin)), e.g. a touch pad discharging. */
    addReadListener(device) {
        this.readListeners.push(device);
        return device;
    }

    addSPI(device) {
        this.spiDevices.push(device);
        this._attach(device);
        return device;
    }

    /** A device sends bytes on a pin: every UART whose RX is that pin receives them. */
    uartFeed(pin, bytes) {
        for (const u of this.uarts.values()) {
            if (u.rx !== pin) continue;
            u.rxq.push(...bytes);
            if (this.tap) this.tap({ kind: 'uart', pin, bytes: Uint8Array.from(bytes), baud: u.baud });
        }
    }

    addPinDevice(device) {
        this._attach(device);
        return device;
    }

    _attach(device) {
        if (device.onPinChanged && !this.pinDevices.includes(device)) {
            this.pinDevices.push(device);
        }
        if (device.tick && !this.tickers.includes(device)) this.tickers.push(device);
        if (device.pixelData && !this.pixelDevices.includes(device)) this.pixelDevices.push(device);
        if ((device.takePulses || device.onPulses) && !this.pulseDevices.includes(device)) this.pulseDevices.push(device);
        if (device.onParallel && !this.parallelDevices.includes(device)) this.parallelDevices.push(device);
        if (device.onPio && !this.pioDevices.includes(device)) this.pioDevices.push(device);
        if (device.record && !this.micDevices.includes(device)) this.micDevices.push(device);
        if ((device.onUartWrite || device.onUartOpen || device.onUartBaudrate) && !this.uartDevices.includes(device)) this.uartDevices.push(device);
        if (device.onPwm && !this.pwmDevices.includes(device)) this.pwmDevices.push(device);
        if (device.onAnalogOut && !this.analogOutDevices.includes(device)) this.analogOutDevices.push(device);
        if (device.attach) device.attach(this);
    }

    /** Milliseconds on the host's monotonic clock. */
    now() { return performance.now(); }

    // ── Edges (countio, frequencyio) ──
    // Every discrete level change of a pin is counted (_writeIn: what drives a board input; onPinChanged: the
    // board's own outputs).  A square wave on a pin (setPeriodic: a PWM output carried by a jumper, a signal
    // generator) isn't sampled: its edges are computed from its frequency and duty since it began, so a count
    // is exact however fast the wave (rises in (t0, t]: floor(f*dt) + 1; falls: floor(f*dt - p) + 1 once f*dt >= p).
    _edge(pin, from, to) {
        if (from === to || from === undefined) return;
        const e = this._edges.get(pin) ?? { rise: 0, fall: 0 };
        if (to) {
            e.rise++;
            const times = this._riseTimes.get(pin) ?? [];
            times.push(this.now());
            if (times.length > 64) times.shift();
            this._riseTimes.set(pin, times);
        } else {
            e.fall++;
        }
        this._edges.set(pin, e);
    }

    _periodicEdges(w, t) {
        const cycles = (w.f * (t - w.t0)) / 1000;
        if (cycles < 0) return { rise: 0, fall: 0 };
        return { rise: Math.floor(cycles) + 1, fall: cycles >= w.p ? Math.floor(cycles - w.p) + 1 : 0 };
    }

    _periodicLevel(w, t) {
        const phase = ((w.f * (t - w.t0)) / 1000) % 1;
        return phase < w.p ? 1 : 0;
    }

    /** A square wave on pin: frequency in Hz, duty 0-65535 (PWMOut's).  0 Hz, or a duty of 0 or 65535, is a
     *  steady level.  The edges the wave had so far stay counted. */
    setPeriodic(pin, frequency, duty) {
        const t = this.now();
        const old = this._periodic.get(pin);
        if (old) {
            const c = this._periodicEdges(old, t);
            const e = this._edges.get(pin) ?? { rise: 0, fall: 0 };
            e.rise += c.rise; e.fall += c.fall;
            this._edges.set(pin, e);
            this._periodic.delete(pin);
        }
        if (frequency > 0 && duty > 0 && duty < 65535) {
            this._periodic.set(pin, { f: frequency, p: duty / 65535, t0: t });
            this.driven.set(pin, 1);
            this._writeIn(pin, 1, false);           // (the wave begins high: its first rise is counted above)
        } else {
            this.drivePin(pin, duty >= 65535 && frequency > 0 ? 1 : 0);
        }
    }

    // ── Analog levels in time (analogbufio) ──
    // An analog signal on a pin (setAnalogWave: an analog signal generator, ...) is described, not stored, so a
    // BufferedIn's samples at its rate are the signal's at each sample's moment (analogAt); a pin with none reads
    // its slot (driveAnalog).  The slot follows the signal each frame too, for AnalogIn.

    /** wave: { shape: 'sine' | 'triangle' | 'square' | 'dc', frequency (Hz), amplitude, offset (0..1 of full
     *  scale) }, or null for none. */
    setAnalogWave(pin, wave) {
        if (!wave) { this._analogWaves.delete(pin); return; }
        this._analogWaves.set(pin, { shape: 'sine', frequency: 100, amplitude: 1, offset: 0.5, ...wave, t0: this.now() });
        this.driveAnalog(pin, this.analogAt(pin, this.now()));
    }

    /** pin's analog level (0..65535) at time t (ms). */
    analogAt(pin, t) {
        const w = this._analogWaves.get(pin);
        if (!w) {
            const off = pin * 4;
            if (!this._analogPtr || off + 4 > this._analogSize) return 0;
            const s = new Uint8Array(this._memory.buffer, this._analogPtr + off, 4);
            return s[2] | (s[3] << 8);
        }
        const phase = ((((t - w.t0) / 1000) * w.frequency) % 1 + 1) % 1;
        const unit = w.shape === 'dc' ? 0.5 : w.shape === 'square' ? (phase < 0.5 ? 1 : 0)
            : w.shape === 'triangle' ? (phase < 0.5 ? phase * 2 : 2 - phase * 2) : 0.5 + 0.5 * Math.sin(2 * Math.PI * phase);
        const v = w.offset + w.amplitude * (unit - 0.5);
        return Math.round(Math.max(0, Math.min(1, v)) * 65535);
    }

    _refreshAnalogWaves(t) {
        for (const pin of this._analogWaves.keys()) this.driveAnalog(pin, this.analogAt(pin, t));
    }

    // ── The board as an I2C target (i2ctarget) ──
    // A controller (js/devices/i2c_controller.mjs) asks for a transaction: write `write`, then read `read` bytes
    // (either may be none).  The bus plays it to the target with that address on those pins, as I2C does: a write
    // phase, a repeated start into the read phase, the controller taking each byte the board writes and NACKing
    // the last it wants.  It settles with { acked, data } (acked false: no target has the address).

    i2cTargetTransfer({ scl = null, sda = null, address, write = [], read = 0 }) {
        for (const t of this._i2cTargets.values()) {
            if (!t.addresses.includes(address) || (scl !== null && t.scl !== scl) || (sda !== null && t.sda !== sda)) continue;
            return new Promise((resolve) => t.queue.push({ address, write: [...write], read, wi: 0, data: [], phase: null, acked: true, resolve }));
        }
        return Promise.resolve({ acked: false, data: [] });
    }

    // ── The board as an SPI target (spitarget) ──
    // A controller (js/devices/spi_controller.mjs) clocks a transfer: its bytes go into the packet the board loaded
    // for it (load_packet's mosi_packet), and the board's (miso_packet) come back.  Asked before the board has a
    // packet loaded, it waits for one.  It settles with { done, data } (done false: the board went away first).
    spiTargetTransfer({ sck = null, write = [] }) {
        for (const t of this._spiTargets.values()) {
            if (sck !== null && t.sck !== sck) continue;
            return new Promise((resolve) => { t.queue.push({ write: [...write], resolve }); this._spiTargetRun(t); });
        }
        return Promise.resolve({ done: false, data: [] });
    }

    _spiTargetRun(t) {
        if (!t.loaded || t.finished || !t.queue.length) return;
        const x = t.queue.shift(), { mosiPtr, misoPtr, len } = t.loaded;
        const mem = new Uint8Array(this._memory.buffer);
        for (let i = 0; i < len; i++) mem[mosiPtr + i] = x.write[i] ?? 0;
        const data = [...mem.slice(misoPtr, misoPtr + len)].slice(0, Math.max(x.write.length, 0) || len);
        t.finished = true;
        x.resolve({ done: true, data });
    }

    /** The DVI framebuffer's pixel (x, y) as [r, g, b] (0-255), as the monitor shows it (js/devices/dvi_monitor.mjs). */
    dviPixel(x, y) {
        const d = this.dvi;
        return d ? dviPixelOf(new DataView(this._memory.buffer, d.ptr), d.stride, d.depth, x, y) : null;
    }

    _ps2Device(id) {
        const port = this._ps2?.get(id);
        return port ? (this.ps2Devices || []).find((d) => d.data === port.data && d.clock === port.clock) : null;
    }

    _i2cTargetNextPhase(t) {
        const x = t.cur;
        if (x.phase === null) x.phase = x.write.length ? 'write' : 'read';
        else if (x.phase === 'write' && x.read > 0) { x.phase = 'read'; x.restart = true; }
        else { x.resolve({ acked: x.acked, data: x.data }); t.cur = null; }
    }
    edgeCount(pin, kind) {
        const e = this._edges.get(pin) ?? { rise: 0, fall: 0 };
        const w = this._periodic.get(pin);
        const c = w ? this._periodicEdges(w, this.now()) : { rise: 0, fall: 0 };
        const rise = e.rise + c.rise, fall = e.fall + c.fall;
        return (kind === 1 ? rise : kind === 2 ? fall : rise + fall) >>> 0;
    }

    /** pin's frequency in Hz: a wave's own; otherwise its rising edges over the last captureMs. */
    frequencyIn(pin, captureMs = 10) {
        const w = this._periodic.get(pin);
        if (w) return Math.round(w.f);
        const now = this.now();
        const times = (this._riseTimes.get(pin) ?? []).filter((x) => now - x <= Math.max(captureMs, 1) * 4);
        if (times.length < 2) return 0;
        return Math.round(((times.length - 1) * 1000) / (times[times.length - 1] - times[0]));
    }

    /** Call once per frame, before running the VM: lets devices time out
     *  (BUSY lines, refresh durations). */
    tick(nowMs) {
        if (this._analogWaves.size) this._refreshAnalogWaves(nowMs);
        for (const d of this.tickers) d.tick(nowMs);
    }

    // ── memory helpers ──

    _bytes(ptr, len) {
        return new Uint8Array(this._memory.buffer, ptr, len);
    }

    _slot(pin) {
        if (!this._gpioPtr || pin * GPIO_SLOT_SIZE >= this._gpioSize) return null;
        return new Uint8Array(this._memory.buffer, this._gpioPtr + pin * GPIO_SLOT_SIZE, GPIO_SLOT_SIZE);
    }

    // ── pins ──

    /** Level the MCU is driving on `pin` (for outputs such as CS or D/C). */
    readPin(pin) {
        const s = this._slot(pin);
        return s ? s[GPIO_VALUE] : 0;
    }

    /** Drive an MCU input from outside (button, interrupt line, BUSY): it stays driven at that level
     *  (an input the program makes of the pin later, or whose pull it changes, reads it). */
    drivePin(pin, level) {
        const v = level ? 1 : 0;
        this.driven.set(pin, v);
        this._writeIn(pin, v);
    }

    _writeIn(pin, v, counted = true) {
        const s = this._slot(pin);
        if (!s) return;
        if (s[GPIO_VALUE] === v && s[GPIO_LATCHED] === v) return;
        if (counted) this._edge(pin, s[GPIO_VALUE], v);
        s[GPIO_VALUE] = v;
        s[GPIO_LATCHED] = v;   // visible to C immediately, not just next frame
        s[GPIO_FLAGS] |= GF_JS_WROTE;
        this._wire.set(pin, v);
        if (this.tap) this.tap({ kind: 'in', pin, level: v });
    }

    // The MCU doesn't drive the pin (C has written its pull's level, or left the level it had): a
    // device driving it wins.  (C used to keep the level the pin last drove, or the pull's, whatever
    // a device drove: review finding R44.)
    _inputReads(pin) {
        if (this.driven.has(pin)) this._writeIn(pin, this.driven.get(pin));
    }

    onPinChanged(pin, value, released = false) {
        const level = value ? 1 : 0;
        if (this._wire.has(pin)) this._edge(pin, this._wire.get(pin), level);
        // (A pin let go of at the level it had makes no edge: the logic analyzer isn't told.)
        if (this.tap && !(released && this._wire.get(pin) === level)) this.tap({ kind: 'out', pin, level });
        this._wire.set(pin, level);
        for (const d of this.pinDevices) d.onPinChanged(pin, value, this, released);
        if (released) this._inputReads(pin);
    }

    // ── ffi.notify hook ──

    notify(type, pin, arg, data) {
        if (type === NOTIFY_PIN_CHANGED) this.onPinChanged(pin, arg, data === NOTIFY_RELEASED);
        else if (type === NOTIFY_PIN_INPUT) this._inputReads(pin);
    }

    // ── WASM imports (module "hw") ──

    imports() {
        return {
            // The port asks to suspend the whole stack where it can't pause (port/vm_abort.c):
            // 0 here, so it busy-waits; a host with JSPI replaces this (js/jspi.mjs).
            suspend: () => 0,
            can_suspend: () => 0,
            source_filter: (pathPtr, pathLen, srcPtr, srcLen) => {
                const td = new TextDecoder();
                const out = this.sourceFilter?.(td.decode(this._bytes(pathPtr, pathLen)), td.decode(this._bytes(srcPtr, srcLen)));
                if (out === null || out === undefined) return -1;
                this._filtered = new TextEncoder().encode(out);
                return this._filtered.length;
            },
            source_filter_copy: (dst) => {
                new Uint8Array(this._memory.buffer, dst, this._filtered.length).set(this._filtered);
                this._filtered = null;
            },
            logic: (ptr, len) => {
                const d = decodeCall(new TextDecoder().decode(this._bytes(ptr, len)));
                this.onLogic?.(d);
            },
            i2c_bus: (scl, sda, frequency) => { this.i2cBuses.set(scl, { sda, frequency }); },
            spi_bus: (clock, mosi, miso, baudrate, polarity, phase, bits) => {
                this.spiBuses.set(clock, { mosi: mosi < 0 ? null : mosi, miso: miso < 0 ? null : miso, baudrate, polarity, phase, bits });
            },
            // OneWire's slots (common-hal/onewireio): a reset is answered if any device is present;
            // a read is the line's wired AND (a device pulling it low wins; with none, the pull-up's 1).
            onewire_reset: (pin) => { let present = false; for (const d of this.oneWire.get(pin) || []) present = d.reset() || present; return present ? 1 : 0; },
            onewire_read_bit: (pin) => { let v = 1; for (const d of this.oneWire.get(pin) || []) v &= d.readBit() ? 1 : 0; return v; },
            onewire_write_bit: (pin, bit) => { for (const d of this.oneWire.get(pin) || []) d.writeBit(bit ? 1 : 0); },
            i2c_transfer: (bus, address, outPtr, outLen, inPtr, inLen) =>
                this._i2c(bus, address, outPtr, outLen, inPtr, inLen),
            spi_transfer: (bus, outPtr, inPtr, len, fill) =>
                this._spi(bus, outPtr, inPtr, len, fill),
            pixels: (pin, ptr, len) => {
                const bytes = this._bytes(ptr, len).slice();
                this.activity.pixels++;
                if (this.tap) this.tap({ kind: 'pixels', pin, bytes });
                for (const d of this.pixelDevices) if (d.dataPin === pin) d.pixelData(bytes, this);
            },
            // The network bridge (js/net/bridge.mjs); without one, no network.
            ...this._networkImports(),
            ...this._audioImports(),
            // alarm.touch.TouchAlarm: is a touch pad on this pin touched?
            // countio and frequencyio (common-hal): the edges a pin has had, and its frequency.
            edge_count: (pin, kind) => { this.tick(this.now()); return this.edgeCount(pin, kind); },
            // The board's own Wi-Fi radio MAC, when the run gives one (mcp/simulator.mjs's mac option): 1 and its 6 bytes,
            // else 0 (modules/network_sim/wifi.py keeps the per-port one).
            net_host_mac: (ptr) => { if (!this.radioMac) return 0; this._bytes(ptr, 6).set(this.radioMac); return 1; },
            // espnow (port/espnow_sim.c): this board's radio as a station on the realm's ESP-NOW air (js/devices/espnow_air.mjs).
            espnow_open: (macPtr) => { (this.espnow ||= new EspNowStation()).open(this._bytes(macPtr, 6)); return 0; },
            espnow_close: () => { this.espnow?.close(); return 0; },
            espnow_send: (destPtr, dataPtr, len) => this.espnow?.send(this._bytes(destPtr, 6), this._bytes(dataPtr, len)) || 0,
            espnow_recv: (srcPtr, destPtr, dataPtr, cap) => {
                const f = this.espnow?.recv();
                if (!f) return -1;
                const mac = (s) => s.split(':').map((x) => parseInt(x, 16));
                this._bytes(srcPtr, 6).set(mac(f.src)); this._bytes(destPtr, 6).set(mac(f.dest));
                const n = Math.min(cap, f.data.length); this._bytes(dataPtr, n).set(f.data.subarray(0, n));
                return n;
            },
            // canio (port/twai_sim.c): this board's TWAI controller as a node on the session's CAN bus (js/devices/can_bus.mjs).
            twai_open: (mode) => { (this.canNode ||= new CanNode()).join(mode); return 0; },
            twai_close: () => { this.canNode?.leave(); return 0; },
            twai_send: (id, flags, dlc, ptr) => (this.canNode?.send(id >>> 0, flags, dlc, this._bytes(ptr, 8)) ? 1 : 0),
            twai_recv: (ptr) => {
                const f = this.canNode?.recv();
                if (!f) return 0;
                const b = this._bytes(ptr, 14);
                b[0] = f.id & 255; b[1] = (f.id >>> 8) & 255; b[2] = (f.id >>> 16) & 255; b[3] = (f.id >>> 24) & 255;
                b[4] = f.flags; b[5] = f.dlc; b.set(f.data, 6);
                return 1;
            },
            twai_pending: () => this.canNode?.queue.length || 0,
            // espcamera (port/esp_camera_sim.c): the board's camera part (js/devices/ov5640.mjs) as the esp32-camera driver
            // sees it: there or not (its probe), its picture's settings, a frame.
            espcam_probe: () => ((this.cameras || []).length ? 1 : 0),
            espcam_config: (kind, width, height, quality, flags) => {
                const cam = (this.cameras || [])[0];
                if (cam) cam.espConfig = { kind: ['rgb565', 'y8', 'jpeg', 'yuyv'][kind] || 'rgb565', width, height, quality, flags };
                return 0;
            },
            espcam_frame: (ptr, cap) => {
                const cam = (this.cameras || [])[0];
                if (!cam) return -1;
                const f = cam.frame(this.now()), n = Math.min(cap, f.bytes.length);
                this._bytes(ptr, n).set(f.bytes.subarray(0, n));
                return n;
            },
            // floppyio (common-hal/floppyio): the floppy drive on these pins (js/devices/floppy_drive.mjs) captures a
            // revolution at rate into the buffer (zeroed first, as the shared loop does); the entries, or -1 when no
            // index pulse comes within waitMs (no drive there, not selected or not spinning); the capture's ms.
            floppy_flux: (dataPin, indexPin, ptr, len, rate, waitMs, msPtr) => {
                const drive = this.pinDevices.find((d) => d.flux && d.pins?.rddata === dataPin && d.pins?.index === indexPin);
                const r = drive ? drive.flux(this.now(), len, rate, waitMs) : { counts: null, ms: waitMs };
                this._bytes(ptr, len).fill(0);
                if (r.counts) this._bytes(ptr, r.counts.length).set(r.counts);
                new DataView(this._memory.buffer).setUint32(msPtr, Math.max(0, Math.round(r.ms)) >>> 0, true);
                return r.counts ? r.counts.length : -1;
            },
            // usb_cdc (port/usb_cdc_sim.c): the host's side of usb_cdc.data, this.usbCdc (usbCdcHost()): what the board
            // writes, kept; what the host sends it, from a queue, and its DTR (flags bit 0).
            usb_cdc_data: (ptr, len) => {
                const h = this.usbCdc;
                if (h) h.received.push(...this._bytes(ptr, len));
            },
            usb_cdc_take: (ptr, cap, flagsPtr) => {
                const h = this.usbCdc;
                new DataView(this._memory.buffer).setUint32(flagsPtr, h && h.dtr ? 1 : 0, true);
                if (!h || !h.outbox.length) return 0;
                const n = Math.min(cap, h.outbox.length);
                this._bytes(ptr, n).set(h.outbox.splice(0, n));
                return n;
            },
            // usb_midi (port/usb_midi_sim.c): the host computer's side, this.usbMidi (usbMidiHost()): each USB-MIDI event
            // packet the board sends, kept; a packet for the board, from a queue (1 copied, 0 none).
            usb_midi_packet: (ptr) => {
                const h = this.usbMidi;
                if (h) h.packets.push({ bytes: this._bytes(ptr, 4).slice(), t: this.now() });
            },
            usb_midi_take: (ptr) => {
                const h = this.usbMidi;
                const pk = h && h.outbox.shift();
                if (!pk) return 0;
                this._bytes(ptr, 4).set(pk);
                return 1;
            },
            // usb_hid (port/usb_hid_sim.c): the host computer's side, this.usbHid (usbHidHost()): each report the board
            // sends, kept; an output report for the board (a keyboard's LEDs), from a queue: its bytes, meta = instance |
            // report_id << 8.
            usb_hid_report: (instance, reportId, ptr, len) => {
                const h = this.usbHid;
                if (h) h.reports.push({ instance, reportId, bytes: this._bytes(ptr, len).slice(), t: this.now() });
            },
            usb_hid_output: (ptr, cap, metaPtr) => {
                const h = this.usbHid;
                const o = h && h.outbox.shift();
                if (!o) return 0;
                const n = Math.min(cap, o.bytes.length);
                this._bytes(ptr, n).set(o.bytes.subarray(0, n));
                new DataView(this._memory.buffer).setUint32(metaPtr, (o.instance | (o.reportId << 8)) >>> 0, true);
                return n;
            },
            // usb_video (port/usb_video_sim.c): the host computer's side, this.usbVideo (usbVideoHost()): whether it streams,
            // with the frame interval it commits (ms); each frame the board sends (the last kept, and a count).
            usb_video_host_wants: (intervalPtr) => {
                const v = this.usbVideo;
                if (!v || !v.open) return 0;
                new DataView(this._memory.buffer).setUint32(intervalPtr, v.intervalMs >>> 0, true);
                return 1;
            },
            usb_video_frame: (ptr, len) => {
                const v = this.usbVideo;
                if (v) { v.last = this._bytes(ptr, len).slice(); v.received++; }
            },
            // usb_audio (port/usb_audio_sim.c): the host computer's side, this.usbAudio (usbAudioHost()): whether it listens to
            // the board's microphone (bit 0) and plays to its speaker (bit 1); the microphone's frames, kept (mic: chunks of
            // little-endian PCM as the board sent them); the speaker's PCM, from a queue.
            usb_audio_host_flags: () => { const a = this.usbAudio; return a ? (a.listen ? 1 : 0) | (a.play ? 2 : 0) : 0; },
            usb_audio_mic: (ptr, len) => {
                const a = this.usbAudio;
                if (a && len) { a.mic.push(this._bytes(ptr, len).slice()); a.micBytes += len; }
            },
            usb_audio_spk: (ptr, cap) => {
                const a = this.usbAudio;
                if (!a || !a.speaker || a.speakerPos >= a.speaker.length) return 0;
                const n = Math.min(cap, a.speaker.length - a.speakerPos);
                this._bytes(ptr, n).set(a.speaker.subarray(a.speakerPos, a.speakerPos + n));
                a.speakerPos += n;
                return n;
            },
            // usb_host (port/usb_host_sim.c): the USB devices on the board's host port (js/devices/usb_devices.mjs).
            usbh_count: () => (this.usbDevices || []).length,
            usbh_desc: (daddr, type, index, langid, ptr, len) => {
                const d = (this.usbDevices || [])[daddr - 1]?.descriptor(type, index);
                if (!d) return -1;
                const n = Math.min(len, d.length); this._bytes(ptr, n).set(d.slice(0, n)); return n;
            },
            usbh_ctrl: (daddr, setupPtr, ptr, len) => {
                const dev = (this.usbDevices || [])[daddr - 1], setup = Array.from(this._bytes(setupPtr, 8));
                if (!dev) return -1;
                const r = dev.control(setup, (setup[0] & 0x80) ? null : Array.from(this._bytes(ptr, len)));
                if (r === null) return -1;
                if (setup[0] & 0x80) { const n = Math.min(len, r.length); this._bytes(ptr, n).set(r.slice(0, n)); return n; }
                return len;
            },
            // An IN poll: the packet's length, -1 (NAK), -2 (no such device), -3 (STALL).
            usbh_in: (daddr, ep, ptr, len) => {
                const dev = (this.usbDevices || [])[daddr - 1];
                if (!dev) return -2;
                const r = dev.in(ep, len, this.now());
                if (r === -1) return -1;
                if (r === null) return -3;
                const n = Math.min(len, r.length); this._bytes(ptr, n).set(r.slice(0, n)); return n;
            },
            usbh_out: (daddr, ep, ptr, len) => { const dev = (this.usbDevices || [])[daddr - 1]; return dev ? (dev.out(ep, Array.from(this._bytes(ptr, len))), len) : -2; },
            // rgbmatrix (common-hal): the RGB565 framebuffer a HUB75 panel part shows (js/devices/hub75.mjs), and its end.
            rgbmatrix_open: (ptr, width, len, depth) => { this.rgbmatrix = { ptr, width, height: len / 2 / width, depth }; return 0; },
            rgbmatrix_close: () => { this.rgbmatrix = null; return 0; },
            rgbmatrix_running: (on) => { if (this.rgbmatrix) this.rgbmatrix.running = !!on; return 0; },
            // imagecapture (common-hal): the frame the camera on these data pins clocks out (js/devices/ov5640.mjs), into
            // the buffer, the rest zeroed; the bytes it gave (0: no camera there).
            camera_capture: (data0, count, ptr, len) => {
                const out = new Uint8Array(this._memory.buffer, ptr, len);
                out.fill(0);
                const cam = (this.cameras || []).find((c) => c.data0 === data0);
                if (!cam) return 0;
                const f = cam.frame(this.now());
                const n = Math.min(len, f.bytes.length);
                out.set(f.bytes.subarray(0, n));
                return n;
            },
            // picodvi (common-hal): the framebuffer the HSTX scans out, which the DVI monitor part shows (dviPixel).
            picodvi_open: (ptr, width, height, depth, stride, outWidth) => {
                this.dvi = { ptr, width, height, depth, stride, outWidth, outHeight: outWidth === 640 ? 480 : 400 };
                return 0;
            },
            picodvi_close: () => { this.dvi = null; return 0; },
            // ps2io (common-hal): a PS/2 port, a keyboard part on its pins (js/devices/ps2_keyboard.mjs).
            ps2_open: (data, clock) => {
                const id = this._ps2Next = (this._ps2Next || 0) + 1;
                (this._ps2 ||= new Map()).set(id, { data, clock });
                return id;
            },
            ps2_close: (id) => { this._ps2?.delete(id); return 0; },
            ps2_len: (id) => { this.tick(this.now()); return this._ps2Device(id)?.received.length ?? 0; },
            ps2_pop: (id) => { const d = this._ps2Device(id); return d && d.received.length ? d.received.shift() : -1; },
            // A command byte to the device: its reply, or -1 (nothing answered: the clock never went low).
            ps2_cmd: (id, byte) => { const d = this._ps2Device(id); return d ? d.command(byte & 0xFF) : -1; },
            // spitarget (common-hal): the board as an SPI target (the bus's spiTargetTransfer).
            spi_target_open: (sck, mosi, miso, ss) => {
                const id = this._spiTargetNext = (this._spiTargetNext || 0) + 1;
                this._spiTargets.set(id, { sck, mosi, miso, ss, loaded: null, queue: [], finished: false });
                return id;
            },
            spi_target_close: (id) => {
                const t = this._spiTargets.get(id);
                if (t) { for (const x of t.queue) x.resolve({ done: false, data: [] }); this._spiTargets.delete(id); }
                return 0;
            },
            // load_packet: the board's buffers for the next transfer.
            spi_target_start: (id, mosiPtr, misoPtr, len) => {
                const t = this._spiTargets.get(id);
                if (t) { t.loaded = { mosiPtr, misoPtr, len }; t.finished = false; this._spiTargetRun(t); }
                return 0;
            },
            spi_target_finished: (id) => { this.tick(this.now()); return this._spiTargets.get(id)?.finished ? 1 : 0; },
            spi_target_end: (id) => {
                const t = this._spiTargets.get(id);
                if (t) { t.loaded = null; t.finished = false; }
                return 0;
            },
            // i2ctarget (common-hal): the board as an I2C target (the bus's i2cTargetTransfer).
            i2c_target_open: (scl, sda, ptr, n) => {
                const id = this._i2cTargetNext++;
                this._i2cTargets.set(id, { scl, sda, addresses: [...new Uint16Array(this._memory.buffer, ptr, n)], queue: [], cur: null });
                return id;
            },
            i2c_target_close: (id) => {
                const t = this._i2cTargets.get(id);
                if (t) { for (const x of [t.cur, ...t.queue]) x?.resolve({ acked: false, data: x.data || [] }); this._i2cTargets.delete(id); }
                return 0;
            },
            // A controller addressing it now?  Into ptr: address, is_read, is_restart (uint32s).
            i2c_target_addressed: (id, ptr) => {
                this.tick(this.now());
                const t = this._i2cTargets.get(id);
                if (!t) return 0;
                if (!t.cur) {
                    if (!t.queue.length) return 0;
                    t.cur = t.queue.shift();
                    this._i2cTargetNextPhase(t);
                }
                const x = t.cur, out = new Uint32Array(this._memory.buffer, ptr, 3);
                out[0] = x.address; out[1] = x.phase === 'read' ? 1 : 0; out[2] = x.restart ? 1 : 0;
                return 1;
            },
            // The next byte the controller writes, or -1 (the write phase is over: a repeated start or a stop).
            i2c_target_read: (id) => {
                const x = this._i2cTargets.get(id)?.cur;
                if (!x || x.phase !== 'write' || x.wi >= x.write.length) return -1;
                return x.write[x.wi++];
            },
            // A byte the board writes: 1 if the controller took it, 0 if it wanted no more (it NACKed the last).
            i2c_target_write: (id, byte) => {
                const x = this._i2cTargets.get(id)?.cur;
                if (!x || x.phase !== 'read' || x.data.length >= x.read) return 0;
                x.data.push(byte & 0xFF);
                return 1;
            },
            i2c_target_ack: (id, ack) => {
                const x = this._i2cTargets.get(id)?.cur;
                if (x && !ack) x.acked = false;
                return 0;
            },
            // The board is done with this phase of the request: on to the next (or the transaction ends).
            i2c_target_done: (id) => {
                const t = this._i2cTargets.get(id);
                if (t?.cur) this._i2cTargetNextPhase(t);
                return 0;
            },
            // analogbufio (common-hal): n samples of pin's level (16-bit) at rate from now, into memory at ptr.
            // The first sample's moment is now + offsetUs (a looping BufferedIn's are in the past).
            analog_samples: (pin, ptr, n, rate, offsetUs) => {
                const t = this.now() + offsetUs / 1000, out = new Uint16Array(this._memory.buffer, ptr, n);
                for (let i = 0; i < n; i++) out[i] = this.analogAt(pin, t + (i * 1000) / rate);
                return n;
            },
            frequency_in: (pin, captureMs) => { this.tick(this.now()); return this.frequencyIn(pin, captureMs); },
            touch_state: (pin) => (this.pinDevices || []).some((d) => d.pin === pin && d.touched) ? 1 : 0,
            // PWM outputs (common-hal/pwmio/PWMOut.c): to devices with onPwm(pin, duty, frequency, bus).
            pwm_set: (pin, duty, frequency) => {
                if (this.tap) this.tap({ kind: 'pwm', pin, duty, frequency });
                for (const d of this.pwmDevices) d.onPwm(pin, duty, frequency, this);
                return 0;
            },
            // DAC outputs (common-hal/analogio/AnalogOut.c): to devices with onAnalogOut(pin, value, bus),
            // and to the tap as an analog level (the logic analyzer draws it, MCP reports it).
            analog_out: (pin, value) => {
                if (this.tap) this.tap({ kind: 'analog', pin, value });
                for (const d of this.analogOutDevices) d.onAnalogOut(pin, value, this);
                return 0;
            },
            // UARTs (common-hal/busio/UART.c): to devices with onUartWrite(txPin, bytes, bus)
            // or onUartOpen(port, tx, rx, baud, bus), and onUartBaudrate(port, baud, bus) when the
            // program sets uart.baudrate; devices send with bus.uartFeed(rxPin, bytes).
            uart_open: (port, tx, rx, baud) => {
                this.uarts.set(port, { tx, rx, baud, rxq: [] });
                for (const d of this.uartDevices) d.onUartOpen?.(port, tx, rx, baud, this);
                return 0;
            },
            uart_write: (port, ptr, len) => {
                const u = this.uarts.get(port);
                if (u) {
                    const b = this._bytes(ptr, len).slice();
                    if (this.tap) this.tap({ kind: 'uart', pin: u.tx, bytes: b, baud: u.baud });
                    for (const d of this.uartDevices) d.onUartWrite?.(u.tx, b, this);
                }
                return len;
            },
            uart_read: (port, ptr, len) => {
                const u = this.uarts.get(port);
                if (!u || !u.rxq.length) return 0;
                const n = Math.min(len, u.rxq.length);
                new Uint8Array(this._memory.buffer, ptr, n).set(u.rxq.splice(0, n));
                return n;
            },
            uart_available: (port) => this.uarts.get(port)?.rxq.length || 0,
            uart_close: (port) => { this.uarts.delete(port); return 0; },
            // uart.baudrate set: what's written and fed from now on is at the new rate (the logic
            // analyzer's drawing and decoding, and its notes, take it from here).
            uart_baudrate: (port, baud) => {
                const u = this.uarts.get(port);
                if (u) u.baud = baud;
                for (const d of this.uartDevices) d.onUartBaudrate?.(port, baud, this);
                return 0;
            },
            // _simhost.request(channel, data): the host's handler for the channel
            // (bus.hostHandlers[channel](bytes) -> bytes | string | null).
            host_request: (chanPtr, chanLen, ptr, len, outPtr, cap) => {
                const chan = new TextDecoder().decode(this._bytes(chanPtr, chanLen));
                const h = this.hostHandlers[chan];
                if (!h) return -1;
                let r = h(this._bytes(ptr, len).slice(), this);
                if (r == null) r = new Uint8Array(0);
                if (typeof r === 'string') r = new TextEncoder().encode(r);
                if (r.length > cap) return -2;
                new Uint8Array(this._memory.buffer, outPtr, r.length).set(r);
                return r.length;
            },
            // The microphone: devices with record(count, rate, bits) -> Uint8Array | Uint16Array.
            audio_record: (ptr, count, rate, bits) => {
                this.tick(this.now());
                for (const d of this.micDevices) {
                    const got = d.record(count, rate, bits);
                    if (got) { new (bits === 16 ? Uint16Array : Uint8Array)(this._memory.buffer, ptr, got.length).set(got); return got.length; }
                }
                return 0;
            },
            // rp2pio state machines (js/devices/pio.mjs): devices with onPio(op, sm, ...).
            // op 0 start (data: the program, cfg: its configuration), 1 write (data, cfg: the element
            // size), 2 loop (ptr/len: the buffer, read in place; cfg: the element size), 3 stop, 4 deinit.
            pio: (op, sm, ptr, len, cfgPtr, cfgLen) => {
                const cfg = cfgLen ? JSON.parse(new TextDecoder().decode(this._bytes(cfgPtr, cfgLen))) : null;
                const data = len && op !== 2 ? this._bytes(ptr, len).slice() : null;
                if (this.tap) this.tap({ kind: 'pio', op, sm, cfg: op === 0 ? cfg : null, data, itemsize: op === 1 || op === 2 ? Number(cfg) || 1 : 0, ptr: op === 2 ? ptr : 0, len: op === 2 ? len : 0 });
                for (const d of this.pioDevices) d.onPio(op, sm, { ptr, len, data, cfg }, this);
                return 0;
            },
            // An 8-bit parallel display bus: devices with onParallel(data0, isCommand, bytes).
            parallel_bus: (data0, command, cs, write, read, frequency) => {
                this.parallelBuses.set(data0, { command, cs, write, read: read < 0 ? null : read, frequency });
            },
            parallel_send: (data0, isCommand, ptr, len) => {
                const bytes = this._bytes(ptr, len);
                if (this.tap) this.tap({ kind: 'parallel', data0, command: Boolean(isCommand), length: len, bytes: bytes.slice(0, 65536) });
                for (const d of this.parallelDevices) if (d.data0 === data0) d.onParallel(Boolean(isCommand), bytes);
                return 0;
            },
            // Pulse trains (IR): devices with takePulses(pin, max) / onPulses(pin, list).
            pulse_read: (gpio, ptr, cap) => {
                this.tick(this.now());          // devices catch up with the clock, as before a pin read
                for (const d of this.pulseDevices) {
                    const got = d.takePulses?.(gpio, cap);
                    if (got) { new Uint16Array(this._memory.buffer, ptr, got.length).set(got); return got.length; }
                }
                return 0;
            },
            // Each mark is a carrier at frequency (Hz) and duty (0-65535), PulseOut's (0: a build from
            // before they were passed: the envelope only).
            pulse_send: (gpio, ptr, count, frequency = 0, duty = 0) => {
                const pulses = Array.from(new Uint16Array(this._memory.buffer, ptr, count));
                if (this.tap) this.tap({ kind: 'pulses', pin: gpio, pulses, frequency, duty });
                for (const d of this.pulseDevices) d.onPulses?.(gpio, pulses);
                return 0;
            },
            // Before C reads an input: devices catch up with the clock.
            pin_update: (pin) => {
                this.tick(this.now());
                const wave = this._periodic.get(pin);
                if (wave) this._writeIn(pin, this._periodicLevel(wave, this.now()), false);   // a wave's level now (its edges counted apart)
                for (const d of this.readListeners) d.onPinRead(pin, this);
            },
        };
    }

    _i2c(bus, address, outPtr, outLen, inPtr, inLen) {
        this.activity.i2c++;
        this.activity.lastI2C = address;
        let device = this.i2cDevices.get(`${bus}:${address}`) || this.i2cDevices.get(address);
        // A probe (an empty write) right after one of the address below is part
        // of a scan (busio.I2C.scan()), not a program looking for this chip.
        const probe = outLen === 0 && inLen === 0;
        const scan = probe && this._lastProbe === `${bus}:${address - 1}`;
        this._lastProbe = probe ? `${bus}:${address}` : null;
        if (!device && this.i2cFallback) device = this.i2cFallback(address, bus, { scan });
        const out = outLen ? this._bytes(outPtr, outLen).slice() : new Uint8Array(0);
        const tap = (ack, read) => { if (this.tap) this.tap({ kind: 'i2c', scl: bus, address, write: out, readLen: inLen, read, ack }); };
        if (!device) { tap(false, null); return -MP_ENODEV; }
        const result = device.i2cTransfer
            ? device.i2cTransfer(out, inLen, this)
            : registerFileTransfer(device, out, inLen);
        if (result === null || result === undefined) {
            if (inLen === 0 && result !== null) { tap(true, new Uint8Array(0)); return 0; }
            tap(false, null);
            return -MP_ENODEV;
        }
        if (inLen) {
            const dst = this._bytes(inPtr, inLen);
            dst.fill(0xFF);
            dst.set(result.subarray(0, inLen));
            tap(true, dst.slice());
        } else tap(true, new Uint8Array(0));
        if (this.log) this.log(`i2c 0x${address.toString(16)} w[${[...out]}] r${inLen}`);
        return 0;
    }

    _spi(bus, outPtr, inPtr, len, fill) {
        this.activity.spi++;
        this.activity.lastSPI = bus;
        const out = outPtr ? this._bytes(outPtr, len).slice() : null;
        // A device is selected when the MCU drives its chip select low: a pin
        // nothing has set up (enabled 0) or that's an input isn't driving it, as
        // a real chip select with its pull-up (the Feather's RFM_CS, when only a
        // FeatherWing on D9 is in use).
        // (A device with csActiveHigh, a Sharp Memory LCD, is selected while its chip select is driven high.)
        const selected = (pin, high) => { const sl = this._slot(pin); return sl ? sl[0] !== 0 && sl[1] !== 0 && sl[GPIO_VALUE] === (high ? 1 : 0) : false; };
        const device = this.spiDevices.find((d) =>
            (d.clockPin === undefined || d.clockPin === bus) && selected(d.csPin, d.csActiveHigh));
        let result = null;
        if (device) result = device.spiTransfer(out, len, fill, this);
        let read = null;
        if (inPtr) {
            const dst = this._bytes(inPtr, len);
            dst.fill(0xFF);              // nothing driving MISO reads as high
            if (result) dst.set(result.subarray(0, len));
            read = dst.slice();
        }
        // (A write-only transfer sends out; a read sends the fill byte.)
        if (this.tap) this.tap({ kind: 'spi', clock: bus, write: out || new Uint8Array(len).fill(fill & 0xFF), read, cs: device ? device.csPin : null });
    }
}

/** Adapter for register-file devices: first written byte sets the register. */
function registerFileTransfer(device, out, inLen) {
    if (out.length > 0) {
        device._registerPointer = out[0];
        const payload = out.subarray(1);
        for (let i = 0; i < payload.length; i++) {
            const r = out[0] + i;
            if (r < device.registers.length) device.registers[r] = payload[i];
        }
        if (payload.length && device.onWrite) device.onWrite(out[0], payload);
    }
    if (inLen === 0) return new Uint8Array(0);
    const start = device._registerPointer || 0;
    return device.onRead
        ? Uint8Array.from(device.onRead(start, inLen))
        : device.registers.slice(start, start + inLen);
}
