// A PC 3.5" 1.44 MB floppy drive with a disk in it, on the pins adafruit_floppy drives (its Floppy class; all active
// low): select, motor, direction (0: step in, towards higher cylinders), step (a cylinder a pulse, 0..79), side (low:
// head 1) from the board; track0 (low at cylinder 0), index (low a moment each revolution, 200 ms at 300 RPM, while
// selected and spinning), ready (low then), protect (low: write-protected) to it; rddata is the selected head's track
// as flux, which floppyio.flux_readinto takes through the port (port's common-hal/floppyio: hw floppy_flux -> flux()).
// The disk: an image of 80 x 2 x 18 sectors of 512 bytes (Uint8Array 1474560, cylinder-major, then head, then sector),
// its tracks encoded by js/devices/mfm_track.mjs (from the IBM format); badCrc: sectors whose data CRC is spoiled, as
// "c,h,r" strings.  Deviation (recorded): the index pulse is held 20 ms rather than a real drive's few, so that pin
// reads between frames see it (flux() computes the index timing itself, exactly).
import { HD, fluxIntervals } from './mfm_track.mjs';

const REV_MS = 60000 / HD.rpm, INDEX_MS = 20;

export class FloppyDrive {
    constructor(pins, { image = null, writeProtected = false, badCrc = [] } = {}) {
        this.pins = pins;               // { select, motor, direction, step, side, track0, index, ready, protect, rddata }
        this.image = image || new Uint8Array(HD.cylinders * HD.heads * HD.sectors * HD.size);
        this.writeProtected = writeProtected;
        this.badCrc = new Set(badCrc);
        this.cylinder = 0;
        this.levels = {};               // the board's levels on its outputs to the drive
        this.spinSince = null;          // when the motor last came on while selected
        this._tracks = new Map();
        this._bus = null;
    }

    attach(bus) { this._bus = bus; this._drive(bus.now()); }

    get selected() { return this.levels[this.pins.select] === 0; }
    get spinning() { return this.selected && this.levels[this.pins.motor] === 0; }
    get head() { return this.levels[this.pins.side] === 0 ? 1 : 0; }

    onPinChanged(pin, value, bus) {
        const prev = this.levels[pin];
        this.levels[pin] = value;
        if (pin === this.pins.step && prev === 1 && value === 0 && this.selected) {
            const inward = this.levels[this.pins.direction] === 0;
            this.cylinder = Math.max(0, Math.min(HD.cylinders - 1, this.cylinder + (inward ? 1 : -1)));
        }
        if (pin === this.pins.motor || pin === this.pins.select) {
            if (this.spinning && this.spinSince === null) this.spinSince = (bus || this._bus).now();
            if (!this.spinning) this.spinSince = null;
        }
        this._drive((bus || this._bus).now());
    }

    tick(nowMs) { this._drive(nowMs ?? this._bus.now()); }

    _phase(now) { return this.spinSince === null ? null : (now - this.spinSince) % REV_MS; }

    _drive(now) {
        const b = this._bus;
        if (!b) return;
        b.drivePin(this.pins.track0, this.selected && this.cylinder === 0 ? 0 : 1);
        const ph = this._phase(now);
        b.drivePin(this.pins.index, ph !== null && ph < INDEX_MS ? 0 : 1);
        b.drivePin(this.pins.ready, this.spinning ? 0 : 1);
        if (this.pins.protect !== undefined) b.drivePin(this.pins.protect, this.selected && this.writeProtected ? 0 : 1);
        if (this.pins.rddata !== undefined) b.drivePin(this.pins.rddata, 1);
    }

    sector(c, h, r) {
        const at = ((c * HD.heads + h) * HD.sectors + (r - 1)) * HD.size;
        return this.image.subarray(at, at + HD.size);
    }

    _track(c, h) {
        const key = `${c},${h}`;
        if (!this._tracks.has(key)) {
            const bad = new Set([...this.badCrc].filter((s) => s.startsWith(key + ',')).map((s) => +s.split(',')[2]));
            this._tracks.set(key, fluxIntervals(c, h, (cc, hh, r) => this.sector(cc, hh, r), { badCrc: bad }));
        }
        return this._tracks.get(key);
    }

    // floppyio.flux_readinto's capture (the shared loop's and RP2's: from the next fall of index, each entry the time
    // from one falling edge of data to the next at rateHz, capped at 255, until index falls again or len entries).
    // { counts, waitMs, ms }: counts null when no index comes within waitMs (not selected, not spinning).
    flux(now, len, rateHz, waitMs) {
        const ph = this._phase(now);
        if (ph === null) return { counts: null, waitMs, ms: waitMs };
        const toIndex = ph === 0 ? 0 : REV_MS - ph;
        if (toIndex > waitMs) return { counts: null, waitMs, ms: waitMs };
        const iv = this._track(this.cylinder, this.head);
        const counts = new Uint8Array(Math.min(len, iv.length - 1));
        let t = 0;
        for (let i = 0; i < counts.length; i++) {           // (the first interval is the alignment to an edge)
            counts[i] = Math.min(255, Math.round(iv[i + 1] * rateHz));
            t += iv[i + 1];
        }
        return { counts, waitMs: toIndex, ms: toIndex + t * 1000 };
    }
}
