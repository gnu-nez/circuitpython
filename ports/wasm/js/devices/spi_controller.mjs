// An SPI controller on the board's pins, for spitarget (the board as the target): it clocks a transfer, its bytes
// into the packet the board loaded and the board's back (js/bus.mjs: spiTargetTransfer), and keeps each result.
export class SPIController {
    constructor(sck, mosi, miso, cs) { this.sck = sck; this.mosi = mosi; this.miso = miso; this.cs = cs; this.transfers = []; }
    attach(bus) { this.bus = bus; }
    /** Clock `write` (bytes) out, the board's bytes in: settles with { done, data }. */
    async transfer(write = []) {
        const r = await this.bus.spiTargetTransfer({ sck: this.sck, write });
        this.transfers.push({ write: [...write], ...r });
        return r;
    }
}
