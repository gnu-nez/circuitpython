// The CAN bus the boards of a session share (canio: port/twai_sim.c, the ESP-IDF TWAI driver the ESP port's chip layer
// calls): each board's controller is a node.  A frame sent reaches every other started node's receive queue, and the
// sender's own when the frame asks for self-reception (loopback); it is acknowledged when another node in normal or
// no-ACK mode received it (a listen-only node receives but never acknowledges).  One bus per JavaScript realm: the
// boards of one Node process (tests, MCP) or one page.  Between the page's tabs: not yet (FUTURE-WORK: how the LAN
// and BLE reach across tabs, to do the same).
const nodes = new Set();

export class CanNode {
    constructor() { this.queue = []; this.mode = 0; this.open = false; }
    join(mode) { this.mode = mode; this.open = true; this.queue = []; nodes.add(this); }
    leave() { this.open = false; nodes.delete(this); }
    /** flags: extd 1, rtr 2, self 4.  Returns whether another node acknowledged it. */
    send(id, flags, dlc, data) {
        const frame = { id, flags: flags & 3, dlc, data: Uint8Array.from(data.subarray(0, 8)) };
        let acked = false;
        for (const n of nodes) {
            if (n === this) continue;
            if (n.queue.length < 32) n.queue.push(frame);
            if (n.mode !== 1) acked = true;
        }
        if (flags & 4) this.queue.push(frame);
        return acked;
    }
    recv() { return this.queue.shift() || null; }
}
