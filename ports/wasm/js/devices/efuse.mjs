// The ESP32-S2's six eFuse key blocks (BLOCK_KEY0 to BLOCK_KEY5), which CircuitPython 11 shows as board.EFUSE_KEY0
// to EFUSE_KEY5 (hardwarekey).  A new chip's are blank.  A key is burned into one once, with its purpose, as
// espefuse.py burn_key does, and can't be changed or read back afterwards (read protection is on unless asked
// otherwise); the chip keeps it across resets and power cycles.  Here MCP's set_hardware_key burns them
// (Simulator.setHardwareKey).
//
// The firmware asks for a slot on the "efuse" host channel (common-hal/hardwarekey): the answer is the purpose
// (0 blank, 1 HMAC_UP, 2 HMAC_DOWN_DIGITAL_SIGNATURE), whether the block is read-protected, and its 32 bytes, which
// the simulated chip uses as the real one's HMAC and Digital Signature peripherals do (never handing them to Python).

export const EFUSE_PURPOSES = { hmac: 1, ds: 2 };

export class EfuseKeys {
    constructor() {
        this.slots = Array.from({ length: 6 }, () => null);    // { purpose, key: Uint8Array(32), readProtect }
    }

    /** Burns a key: slot 0-5, purpose 'hmac' (HMAC_UP) or 'ds' (HMAC_DOWN_DIGITAL_SIGNATURE), key 32 bytes. */
    burn(slot, purpose, key, { readProtect = true } = {}) {
        if (!Number.isInteger(slot) || slot < 0 || slot > 5) throw new Error('slot: 0 to 5 (BLOCK_KEY0 to BLOCK_KEY5)');
        if (!(purpose in EFUSE_PURPOSES)) throw new Error(`purpose: ${Object.keys(EFUSE_PURPOSES).join(' or ')}`);
        if (!(key instanceof Uint8Array) || key.length !== 32) throw new Error('key: 32 bytes');
        if (this.slots[slot]) throw new Error(`BLOCK_KEY${slot} is already burned (${this.slots[slot].purpose}): an eFuse can't be burned twice`);
        this.slots[slot] = { purpose, key: key.slice(), readProtect: !!readProtect };
    }

    /** What each slot holds, without the keys. */
    list() {
        return this.slots.map((s, i) => ({ slot: i, name: `EFUSE_KEY${i}`, purpose: s ? s.purpose : 'unused', read_protected: s ? s.readProtect : false }));
    }

    attach(bus) {
        bus.hostHandlers.efuse = (bytes) => {
            const s = this.slots[bytes[0]];
            if (!s) return new Uint8Array(0);
            const out = new Uint8Array(34);
            out[0] = EFUSE_PURPOSES[s.purpose];
            out[1] = s.readProtect ? 1 : 0;
            out.set(s.key, 2);
            return out;
        };
        return this;
    }
}
