// test_standard.mjs — Smoke test for wasm-tmp standard variant.
//
// Tests that the WASM binary loads, exports are present, and the
// frame loop initializes without crashing.

import { readFile } from 'node:fs/promises';
import { WASI } from 'node:wasi';
import v8 from 'node:v8';

v8.setFlagsFromString('--no-turbo-fast-api-calls');   // (as js/node-host.mjs: node:wasi's calls the regular way)

const wasmBytes = await readFile(new URL('../build-standard/circuitpython.wasm', import.meta.url));
const wasm = await WebAssembly.compile(wasmBytes);

// WASI provides fd operations for our VFS POSIX layer
const wasi = new WASI({
    version: 'preview1',
    preopens: { '/': '.' },
});

// Build import object: WASI + our port imports (stubs for now)
const imports = {
    ...wasi.getImportObject(),
    // (Any host function not listed answers 0: these tests run the core, and a new one, as the audio streams'
    // were, doesn't break them.)
    hw: new Proxy({ i2c_transfer: () => -19, spi_transfer: () => {}, pin_update: () => {}, pixels: () => {}, net_enabled: () => 0, net_resolve: () => 0, net_result: () => -23, net_open: () => 0, net_state: () => -23, net_send: () => -23, net_recv: () => -23, net_close: () => 0, net_listen: () => -23, net_accept: () => -23, audio_play: () => 0, audio_play_encoded: () => 0, audio_stop: () => 0, audio_pause: () => 0, pulse_read: () => 0, pulse_send: () => 0, parallel_send: () => 0, pio: () => 0, audio_record: () => 0, host_request: () => -1, uart_open: () => 0, uart_write: (p, a, n) => n, uart_read: () => 0, uart_available: () => 0, uart_close: () => 0, uart_baudrate: () => 0, pwm_set: () => 0, analog_out: () => 0, touch_state: () => 0, suspend: () => 0, can_suspend: () => 0, i2c_bus: () => {}, spi_bus: () => {}, source_filter: () => -1, source_filter_copy: () => {}, logic: () => {} }, { get: (t, k) => (k in t ? t[k] : () => 0) }),  // no devices (suspend: no JSPI here)
    ffi: {
        request_frame: () => {},
        notify: (type, pin, arg, data) => {},
    },
    port: {
        getCpuTemperature: () => 25000,
        getCpuVoltage: () => 3300,
        getMonotonicMs: () => Math.floor(performance.now()),
        registerPinListener: (pin) => {},
        unregisterPinListener: (pin) => {},
    },
    memfs: {
        register: (pathPtr, pathLen, dataPtr, dataSize) => {},
    },
};

let instance;
try {
    instance = await WebAssembly.instantiate(wasm, imports);
} catch (e) {
    console.error('FAIL: instantiation error:', e.message);
    process.exit(1);
}

const exports = instance.exports;

// Check critical exports exist
const requiredExports = [
    'chassis_init', 'chassis_frame',
    'cp_port_memory_addr', 'cp_port_memory_size',
    'cp_ctrl_c', 'cp_ctrl_d',
    'cp_input_buf_addr', 'cp_input_buf_size',
    'cp_start_code', 'cp_start_repl',
    'hal_mark_gpio_dirty', 'hal_mark_analog_dirty',
    'hal_get_change_count',
];

let missing = [];
for (const name of requiredExports) {
    if (typeof exports[name] !== 'function') {
        missing.push(name);
    }
}

if (missing.length > 0) {
    console.error('FAIL: missing exports:', missing.join(', '));
    process.exit(1);
}
console.log('OK: all required exports present');

// Initialize
try {
    wasi.initialize(instance);
} catch (e) {
    // Some WASI implementations want start() not initialize()
    // If neither works, the binary may define _start
}

try {
    exports.chassis_init();
    console.log('OK: chassis_init succeeded');
} catch (e) {
    console.error('FAIL: chassis_init error:', e.message);
    process.exit(1);
}

// Check port memory
const memAddr = exports.cp_port_memory_addr();
const memSize = exports.cp_port_memory_size();
console.log(`OK: port_mem at 0x${memAddr.toString(16)}, ${memSize} bytes`);

// (The generic boards' pool, the Pico 2 W's 417,464 bytes (CircuitPython 11.0.1's), in port_mem with the rest: the memory model, 466.  It was
// 512K, the static GC heap every board had before.)
if (memSize < 417464) {
    console.error(`FAIL: port_mem too small: ${memSize} (expected at least the generic boards' pool, 417,464 bytes)`);
    process.exit(1);
}

// Run a frame
try {
    const now_us = Math.floor(performance.now() * 1000);
    const rc = exports.chassis_frame(now_us, 10000); // 10ms budget
    console.log(`OK: chassis_frame returned RC=${rc}`);
} catch (e) {
    console.error('FAIL: chassis_frame error:', e.message);
    process.exit(1);
}

// Test HAL
try {
    exports.hal_mark_gpio_dirty(5);
    const changes = exports.hal_get_change_count();
    console.log(`OK: hal_mark_gpio_dirty(5), change_count=${changes}`);
} catch (e) {
    console.error('FAIL: HAL error:', e.message);
    process.exit(1);
}

// Run a few more frames
for (let i = 0; i < 5; i++) {
    const now_us = Math.floor(performance.now() * 1000);
    exports.chassis_frame(now_us, 10000);
}
console.log('OK: 5 additional frames completed');

console.log('\nAll tests passed.');
