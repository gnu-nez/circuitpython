// An I2C controller on two of the board's pins, for i2ctarget (the board as the target): it writes bytes to an
// address and reads bytes back (js/bus.mjs: i2cTargetTransfer), and keeps what came of each transfer.
export class I2CController {
    constructor(scl, sda) { this.scl = scl; this.sda = sda; this.transfers = []; }
    attach(bus) { this.bus = bus; }
    /** Write `write` (bytes) to address, then read `read` bytes: settles with { acked, data }. */
    async transfer(address, write = [], read = 0) {
        const r = await this.bus.i2cTargetTransfer({ scl: this.scl, sda: this.sda, address, write, read });
        this.transfers.push({ address, write: [...write], read, ...r });
        return r;
    }
}
