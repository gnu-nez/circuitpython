// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/chassis/port_memory.c by CircuitPython contributors
// SPDX-FileCopyrightText: Based on ports/wasm/supervisor/port_memory.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// port/port_memory.c — Static port memory + MEMFS registration.
//
// Design refs:
//   design/wasm-layer.md                    (wasm layer, port owns memory)
//   design/behavior/01-hardware-init.md     (GPIO init, pin reset)

#include "port/port_memory.h"
#include "port/memfs_imports.h"

// ── Instances ──

port_memory_t port_mem;

// ── Helper: register one region ──

static void register_region(const char *path, void *ptr, uint32_t size) {
    memfs_register(path, ptr, size);
}

// ── MEMFS registration ──

void port_memory_register(void) {
    // Port core
    register_region("/port/state",
        &port_mem.state, sizeof(port_mem.state));

    // HAL
    register_region("/hal/gpio",
        port_mem.hal_gpio, sizeof(port_mem.hal_gpio));
    register_region("/hal/analog",
        port_mem.hal_analog, sizeof(port_mem.hal_analog));
    register_region("/hal/neopixel",
        port_mem.hal_neopixel, sizeof(port_mem.hal_neopixel));
    register_region("/hal/serial/rx",
        &port_mem.serial_rx, sizeof(port_mem.serial_rx));
    register_region("/hal/serial/tx",
        &port_mem.serial_tx, sizeof(port_mem.serial_tx));

    // VM: the board's pool (its GC heap's areas and its Python stack among what's in it: the memory model)
    register_region("/py/heap",
        port_mem.heap_pool, sizeof(port_mem.heap_pool));

    // VM: input buffer
    register_region("/py/input",
        port_mem.input_buf, sizeof(port_mem.input_buf));
}

// ── WASM exports — JS can inspect port memory layout ──

__attribute__((export_name("cp_port_memory_addr")))
uintptr_t cp_port_memory_addr(void) {
    return (uintptr_t)&port_mem;
}

__attribute__((export_name("cp_port_memory_size")))
uint32_t cp_port_memory_size(void) {
    return (uint32_t)sizeof(port_memory_t);
}

// The port heap's bounds (supervisor/shared/port.c's port_heap_init: TLSF over them), the board's pool.
uint32_t *port_heap_get_bottom(void) {
    return (uint32_t *)port_mem.heap_pool;
}

uint32_t *port_heap_get_top(void) {
    return (uint32_t *)(port_mem.heap_pool + sizeof(port_mem.heap_pool));
}
