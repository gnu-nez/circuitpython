// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/chassis/port_memory.h by CircuitPython contributors
// SPDX-FileCopyrightText: Based on ports/wasm/supervisor/port_memory.h by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// port/port_memory.h — Port-owned memory layout for MEMFS-in-linear-memory.
//
// The port owns all static memory and provides regions to the supervisor
// and the VM.  Every named region is also a MEMFS file:
// C accesses via pointer, JS accesses via memfs — same bytes in WASM
// linear memory.
//
// At init, each region is registered with MEMFS via the memfs_register()
// WASM import.  No copy, no alias — the MEMFS file IS the struct field.
//
// Design refs:
//   design/wasm-layer.md                    (wasm layer, port owns memory)
//   design/behavior/01-hardware-init.md     (GPIO layout, 32 pins)
//   design/behavior/02-serial-and-stack.md  (serial rings, stack)
//   design/behavior/05-vm-lifecycle.md      (GC heap, pystack)
//
// Memory map (MEMFS paths → struct fields):
//
//   /port/state          port_state_t       Port state machine
//   /hal/gpio            12 bytes × 32      GPIO pin slots
//   /hal/analog          4 bytes × 32       ADC values
//   /hal/serial/rx       ring buffer        Serial input (JS→C)
//   /hal/serial/tx       ring buffer        Serial output (C→JS)
//   /py/heap             GC heap            MicroPython garbage collector
//   /py/ctx/0/pystack    the Python stack   (the name is from a design with several)
//   /py/input            buffer             JS→C string passing

#ifndef PORT_MEMORY_H
#define PORT_MEMORY_H

#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>

#include "port/constants.h"

// ── Configuration ──

#ifndef PORT_GC_HEAP_SIZE
#define PORT_GC_HEAP_SIZE       (512 * 1024)    // 512K GC heap
#endif

#define PORT_PYSTACK_SIZE       (8 * 1024)      // 8K: the Python stack
#define PORT_INPUT_BUF_SIZE     4096            // JS→C string passing buffer
#define PORT_SERIAL_BUF_SIZE    4096            // bytes per serial direction
#define PORT_ANALOG_SLOT_SIZE   4              // bytes per analog channel
#define PORT_NEOPIXEL_HEADER    4              // [pin:u8][enabled:u8][num_bytes:u16le]
#define PORT_NEOPIXEL_MAX_BYTES (64 * 4)       // 64 pixels × 4 bytes (RGBW)
#define PORT_NEOPIXEL_REGION_SIZE (PORT_NEOPIXEL_HEADER + PORT_NEOPIXEL_MAX_BYTES)

// ── Port state — the port's own execution state ──
// Laid out for direct JS reads from linear memory.
// Byte offsets are defined in constants.h (PS_* macros).

typedef struct {
    uint32_t phase;         // current lifecycle phase
    uint32_t sub_phase;     // within-phase position
    uint32_t frame_count;   // monotonic frame counter
    uint32_t now_us;        // current frame timestamp (us, snapshot from JS)
    uint32_t budget_us;     // frame budget (us)
    uint32_t elapsed_us;    // elapsed time this frame
    uint32_t status;        // last frame result code (RC_*)
    uint32_t flags;         // port flags (PF_*)
} port_state_t;

// ── Serial ring buffers ──
// Simple ring: first 8 bytes are head/tail uint32, rest is data.

typedef struct {
    uint32_t write_head;
    uint32_t read_head;
    uint8_t  data[PORT_SERIAL_BUF_SIZE - 8];
} serial_ring_t;

// ── VM abort reasons ──
// Why the VM was halted (readable by JS to decide when to re-enter).

#define VM_ABORT_NONE        0  // normal completion
#define VM_ABORT_BUDGET      1  // frame budget expired
#define VM_ABORT_WFE         2  // waiting: a sleep, an input(), an idle wait (wasm_wfe)

// ── VM flags ──

#define VM_FLAG_INITIALIZED  (1 << 0)  // mp_init() has been called

// ── The port memory layout ──
// One struct, everything MEMFS-registered.  The port owns it;
// everyone else gets pointers.
//
// Ordering: large aligned regions first (GC heap, the Python stack),
// then smaller structures.

typedef struct {
    // ── VM allocation: GC heap ──
    // /py/heap — MicroPython garbage collector
    uint8_t gc_heap[PORT_GC_HEAP_SIZE]
        __attribute__((aligned(sizeof(void *))));

    // /py/ctx/0/pystack — the Python stack (the frames of the running
    // program or REPL statement)
    uint8_t pystack[PORT_PYSTACK_SIZE]
        __attribute__((aligned(sizeof(void *))));

    // ── Port core ──

    // /port/state — port state machine
    port_state_t state;

    // ── HAL ──

    // /hal/gpio — GPIO pin slots (12 bytes × 32 pins)
    uint8_t hal_gpio[GPIO_MAX_PINS * GPIO_SLOT_SIZE];

    // /hal/analog — ADC values (4 bytes × 32 channels)
    uint8_t hal_analog[GPIO_MAX_PINS * PORT_ANALOG_SLOT_SIZE];

    // /hal/neopixel — NeoPixel pixel data
    // Header: [pin:u8] [enabled:u8] [num_bytes:u16le]
    // Data: GRB or GRBW bytes, up to PORT_NEOPIXEL_MAX_BYTES
    uint8_t hal_neopixel[PORT_NEOPIXEL_REGION_SIZE];

    // /hal/serial/rx — serial input (JS→C)
    serial_ring_t serial_rx;

    // /hal/serial/tx — serial output (C→JS)
    serial_ring_t serial_tx;

    // ── HAL dirty flags ──
    // Bitmask: bit N = pin N changed since last hal_step().
    // JS sets these when writing to /hal/ endpoints.
    // C reads and clears them in hal_step().
    volatile uint64_t hal_gpio_dirty;     // one bit per pin (GPIO_MAX_PINS <= 64)
    volatile uint64_t hal_analog_dirty;   // one bit per channel
    volatile uint32_t hal_change_count;   // monotonic, any change

    // ── JS→C string passing buffer ──
    // /py/input
    char input_buf[PORT_INPUT_BUF_SIZE];

    // ── VM state ──
    uint32_t vm_flags;         // VM_FLAG_*
    uint32_t vm_abort_reason;  // VM_ABORT_* (why VM was halted)

    // ── A paused sleep's deadline ──
    // The time (mp_hal_ticks_ms) until which a paused program isn't
    // resumed (port/vm_abort.c sets it, port/port_step.c waits for it).
    // 0 = no deadline.
    uint32_t wakeup_ms;
} port_memory_t;

// The single instance — defined in port_memory.c
extern port_memory_t port_mem;

// ── Lifecycle ──

// Register all regions with MEMFS (call once at init)
void port_memory_register(void);

// ── Convenience accessors ──

// GPIO slot pointer for pin N
static inline uint8_t *gpio_slot(int pin) {
    return &port_mem.hal_gpio[pin * GPIO_SLOT_SIZE];
}

// Analog slot pointer for channel N
static inline uint8_t *analog_slot(int ch) {
    return &port_mem.hal_analog[ch * PORT_ANALOG_SLOT_SIZE];
}

// Port state
static inline port_state_t *port_state(void) {
    return &port_mem.state;
}

// GC heap
static inline uint8_t *port_gc_heap(void) { return port_mem.gc_heap; }
static inline size_t port_gc_heap_size(void) { return PORT_GC_HEAP_SIZE; }

// The Python stack
static inline uint8_t *port_pystack(void) { return port_mem.pystack; }
static inline uint8_t *port_pystack_end(void) { return port_mem.pystack + PORT_PYSTACK_SIZE; }

// Input buffer
static inline char *port_input_buf(void) { return port_mem.input_buf; }
static inline size_t port_input_buf_size(void) { return PORT_INPUT_BUF_SIZE; }

#endif // PORT_MEMORY_H
