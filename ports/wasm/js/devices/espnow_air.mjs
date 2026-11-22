// The air ESP-NOW frames cross between the boards of one realm (a Node process, a page): espnow's port/espnow_sim.c,
// under the ESP port's own chip layer.  Each board's radio is a station by its MAC (the per-port identity); a frame to
// the broadcast address reaches every other station, a unicast the station with that MAC.  Between the page's tabs:
// not yet (FUTURE-WORK, as the CAN bus).
const stations = new Map();
const BROADCAST = 'ff:ff:ff:ff:ff:ff';
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(':');

export class EspNowStation {
    constructor() { this.queue = []; this.mac = null; }
    open(mac) { this.close(); this.mac = hex(mac); this.queue = []; stations.set(this.mac, this); }
    close() { if (this.mac && stations.get(this.mac) === this) stations.delete(this.mac); this.mac = null; }
    /** Returns how many stations got it. */
    send(dest, data) {
        const d = hex(dest), frame = { src: this.mac, dest: d, data: Uint8Array.from(data) };
        let got = 0;
        for (const [mac, st] of stations) {
            if (st === this || (d !== BROADCAST && mac !== d)) continue;
            if (st.queue.length < 64) st.queue.push(frame);
            got++;
        }
        return got;
    }
    recv() { return this.queue.shift() || null; }
}
