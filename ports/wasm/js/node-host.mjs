// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// js/node-host.mjs — running a build in Node, shared by the test runner
// (sim_tests/run_py.mjs) and the MCP simulator (mcp/simulator.mjs), so they
// drive the port the same way:
//   bootBuild()   WASI (the drive folder as "/"), the imports (the hardware
//                 bus, the port's, memfs regions), chassis_init, the regions
//                 attached to the bus
//   serialDrain() what the program printed since the last call, as UTF-8
//                 (a character split across frames waits for its next byte)
//   startFile()   a program file into the input buffer and cp_exec

import { WASI } from 'node:wasi';
import v8 from 'node:v8';
import { suspender } from './jspi.mjs';

// node:wasi's functions are V8 fast API functions.  Called the fast way (from optimized code, such as a wasm-to-JS
// wrapper once it has tiered up), one that allocates (uvwasi's poll_oneoff, path_open, ...) can start a garbage
// collection inside the call, and Node 22 then crashes walking the stack (SIGSEGV in IterateTurbofanOptimizedFrame).
// Without fast API calls, every call takes the regular path.
v8.setFlagsFromString('--no-turbo-fast-api-calls');

export const CP_EXEC_FILE = 1;
const TX_DATA = 4096 - 8;

/**
 * @param {WebAssembly.Module} module  a compiled circuitpython.wasm
 * @param {object} o
 *   root          the folder seen as "/"
 *   bus           a HardwareBus
 *   wasiOptions   more options for node:wasi (stdin, stdout, stderr, returnOnExit)
 *   onMissing     (path) => void: a path the program tried to open that doesn't exist
 * @returns {{ ex, instance, regions: Map<string, number> }}
 */
export async function bootBuild(module, { root, bus, wasiOptions = {}, onMissing = null, jspi = true, onSuspendTick = null }) {
    const regions = [];
    const wasi = new WASI({ version: 'preview1', preopens: { '/': root }, ...wasiOptions });
    const wasiImports = wasi.getImportObject();
    let ex = null;
    const preview1 = wasiImports.wasi_snapshot_preview1;
    if (onMissing && preview1?.path_open) {
        const realOpen = preview1.path_open;
        preview1.path_open = (fd, dirflags, pathPtr, pathLen, ...rest) => {
            const r = realOpen(fd, dirflags, pathPtr, pathLen, ...rest);
            if (r === 44 && ex) onMissing(new TextDecoder().decode(new Uint8Array(ex.memory.buffer, pathPtr, pathLen)));
            return r;
        };
    }
    // JSPI (js/jspi.mjs): where the VM can't pause, the whole stack suspends a frame at a
    // time while the device models go on; ex.chassis_frame then returns a promise.
    const susp = suspender({ enabled: jspi, onTick: () => { bus.tick(performance.now()); onSuspendTick?.(); } });
    const hw = bus.imports();
    hw.suspend = susp.suspend;
    hw.can_suspend = susp.canSuspend;
    const imports = {
        ...wasiImports,
        ffi: { request_frame: () => {}, notify: (t, pin, arg, data) => bus.notify(t, pin, arg, data) },
        hw,
        port: {
            getCpuTemperature: () => 25000, getCpuVoltage: () => 3300,
            getMonotonicMs: () => Math.floor(performance.now()),
            registerPinListener: () => {}, unregisterPinListener: () => {},
        },
        memfs: { register: (pathPtr, pathLen, dataPtr, dataSize) => regions.push({ pathPtr, pathLen, dataPtr, dataSize }) },
    };
    const instance = await WebAssembly.instantiate(module, imports);
    ex = susp.active ? { ...instance.exports, chassis_frame: susp.wrapFrame(instance.exports.chassis_frame) } : instance.exports;
    try { wasi.initialize(instance); } catch { /* a reactor without _initialize */ }
    // The start-up window (simulated safe mode): a board waits 1 s at each start; CPWASM_SAFE_MODE_WAIT=0 skips it, for
    // the tests (the sweep and the verification set it): every Node host boots here (the Simulator sets its own after).
    if (process.env.CPWASM_SAFE_MODE_WAIT === '0') ex.cp_set_safe_mode_wait?.(0);
    ex.chassis_init();
    bus.setMemory(ex.memory);
    bus.setExports?.(ex);              // (usb_audio's host: bus.usbAudioHost().sampleRate())
    const byName = new Map();
    for (const r of regions) {
        const name = new TextDecoder().decode(new Uint8Array(ex.memory.buffer, r.pathPtr, r.pathLen));
        bus.attachRegion(name, r.dataPtr, r.dataSize);
        byName.set(name, r.dataPtr);
    }
    return { ex, instance, regions: byName, jspi: susp };
}

/** A function returning what the program printed since its last call (UTF-8, possibly split). */
export function serialDrain(ex) {
    const tx = ex.cp_serial_tx_addr();
    const decoder = new TextDecoder();
    return () => {
        const view = new DataView(ex.memory.buffer);
        const bytes = new Uint8Array(ex.memory.buffer);
        let r = view.getUint32(tx + 4, true);
        const w = view.getUint32(tx, true);
        if (r === w) return '';
        const chunk = [];
        while (r !== w) { chunk.push(bytes[tx + 8 + r]); r = (r + 1) % TX_DATA; }
        view.setUint32(tx + 4, r, true);
        return decoder.decode(new Uint8Array(chunk), { stream: true });
    };
}

/** Put a path in the input buffer and run it as the program: cp_exec's result (-1 busy, -2 couldn't compile). */
export function startFile(ex, file) {
    const enc = new TextEncoder().encode(file);
    new Uint8Array(ex.memory.buffer, ex.cp_input_buf_addr(), enc.length).set(enc);
    return ex.cp_exec(CP_EXEC_FILE, enc.length);
}
