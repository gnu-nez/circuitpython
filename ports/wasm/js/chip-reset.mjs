// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/chip-reset.mjs — a chip reset, for both hosts: js/board.mjs (the page and its worker) and
// mcp/simulator.mjs (the MCP server and the tests).  A real chip's reset reinitialises its RAM, all but what the chip
// keeps (RTC memory, and flash, which isn't RAM), so the firmware's memory above the stack (its static data and its
// heap: malloc's state is static too, so the two go together) is put back to its image at power-on, and what the
// firmware lists as kept (port/chip_reset.c: the drive and NVM, the board's power, and by the chip's rules
// sleep_memory, RTC memory, the RTC, the wake) is written back over it; then cp_chip_power_on() applies the rest.
// The stack (wasm-ld's default: stack first, below __global_base) is never touched, so this is safe between frames.

/** The memory's image at power-on: taken once the first boot's setup is done (the drive's image, the settings), before
 *  the first frame.  Null for a build without chip resets (an older one): it resets the old way. */
export function powerOnSnapshot(exports) {
    if (!exports?.cp_static_base || !exports.cp_chip_power_on || !exports.cp_chip_reset_pending) return null;
    exports.fat_image_addr?.();         // (the drive's image allocated, at its first use: port/ram_flash.c)
    const base = exports.cp_static_base();
    return { base, image: new Uint8Array(exports.memory.buffer).slice(base) };
}

/** After a frame (its output drained): when the firmware has asked for a chip reset, do it.  Returns its kind (1
 *  microcontroller.reset(), 2 the RESET button, 3 the watchdog, 4 a deep-sleep wake on battery), 0 when none was asked. */
export function chipResetIfPending(exports, snapshot) {
    const kind = exports?.cp_chip_reset_pending?.() || 0;
    if (!kind || !snapshot) return 0;
    const n = exports.cp_chip_keep_list(kind);
    const table = exports.cp_chip_keep_table();
    const view = new DataView(exports.memory.buffer);
    const kept = [];
    for (let i = 0; i < n; i++) {
        const addr = view.getUint32(table + 8 * i, true);
        const len = view.getUint32(table + 8 * i + 4, true);
        kept.push([addr, new Uint8Array(exports.memory.buffer, addr, len).slice()]);
    }
    // (The memory can only have grown since the snapshot: what's above it is left as it is, which malloc's restored
    // state no longer refers to.)
    const mem = new Uint8Array(exports.memory.buffer);
    mem.set(snapshot.image, snapshot.base);
    for (const [addr, bytes] of kept) mem.set(bytes, addr);
    exports.cp_chip_power_on();
    return kind;
}
