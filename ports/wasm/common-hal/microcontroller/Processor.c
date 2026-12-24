// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/common-hal/microcontroller/Processor.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// Processor.c — Virtual processor for WASM port.
//
// get/set_frequency are functional for prototyping: set_frequency
// stores the value, get_frequency returns it with a note on first
// access that this is simulated.

#include "port/hw_imports.h"         // (hw_net_host_mac: the uid, below; every board)
#if CIRCUITPY_ALARM
#include "common-hal/alarm/__init__.h"
#endif
#include "common-hal/microcontroller/Processor.h"
#include "shared-bindings/microcontroller/Processor.h"
#include "shared-bindings/microcontroller/ResetReason.h"
#include "py/runtime.h"

#include "port/ffi_imports.h"

#include <math.h>
#include <stdio.h>
#include <string.h>

// The chip's clock at power-on (chips/<chip>/chip.h); the generic board's, 100 MHz.
#ifndef CHIP_CPU_FREQUENCY_HZ
#define CHIP_CPU_FREQUENCY_HZ (100000000)
#endif
static uint32_t _cpu_frequency = CHIP_CPU_FREQUENCY_HZ;
static bool _freq_note_shown = false;

float common_hal_mcu_processor_get_temperature(void) {
    int32_t milli_c = port_get_cpu_temperature();
    if (milli_c == INT32_MIN) {
        return (float)NAN;
    }
    return (float)milli_c / 1000.0f;
}

float common_hal_mcu_processor_get_voltage(void) {
    int32_t mv = port_get_cpu_voltage();
    if (mv == 0) {
        return (float)NAN;
    }
    return (float)mv / 1000.0f;
}

uint32_t common_hal_mcu_processor_get_frequency(void) {
    if (!_freq_note_shown) {
        _freq_note_shown = true;
        fprintf(stderr, "[wasm] cpu.frequency is simulated (%u Hz)\n",
                (unsigned)_cpu_frequency);
    }
    return _cpu_frequency;
}

// The clock for the port's own sums (sdioio's SD clock), without the note.
uint32_t wasm_cpu_frequency(void) {
    return _cpu_frequency;
}

void common_hal_mcu_processor_set_frequency(mcu_processor_obj_t *self,
    uint32_t frequency) {
    _cpu_frequency = frequency;
    _freq_note_shown = false;  // show note again on next get
}

// The chip's unique ID, of its real length (chips/<chip>/chip.h).  An ESP32-S2's is its base MAC, the Wi-Fi station
// MAC's bytes (ports/espressif: esp_efuse_mac_get_default): this run's radio MAC when one is given (the MCP gives each
// simulated board its own), else the default the wifi stand-in uses (modules/network_sim/wifi.py).  Other chips': a
// stable ID from the board id (FNV-1a), with this run's MAC mixed in when given, so two boards of a kind differ as two
// chips do.  Never the host's (nothing here reads host state).
void common_hal_mcu_processor_get_uid(uint8_t raw_id[]) {
    uint8_t mac[6];
    bool run_mac = hw_net_host_mac(mac) != 0;
    #if defined(CHIP_UID_IS_BASE_MAC)
    static const uint8_t default_mac[6] = {0x7c, 0xdf, 0xa1, 0x00, 0x5e, 0x01};
    memcpy(raw_id, run_mac ? mac : default_mac, 6);
    #else
    #ifndef CIRCUITPY_BOARD_ID
    #define CIRCUITPY_BOARD_ID "wasm"
    #endif
    const uint64_t prime = 0x100000001b3ULL;
    uint64_t h = 0xcbf29ce484222325ULL;
    for (const char *c = CIRCUITPY_BOARD_ID; *c; c++) {
        h = (h ^ (uint8_t)*c) * prime;
    }
    for (int i = 0; run_mac && i < 6; i++) {
        h = (h ^ mac[i]) * prime;
    }
    for (int i = 0; i < COMMON_HAL_MCU_PROCESSOR_UID_LENGTH; i++) {
        if (i % 8 == 0 && i > 0) {
            h = (h ^ (uint64_t)i) * prime;
        }
        raw_id[i] = (uint8_t)(h >> (8 * (i % 8)));
    }
    #endif
}

mcu_reset_reason_t common_hal_mcu_processor_get_reset_reason(void) {
    #if CIRCUITPY_ALARM
    if (wasm_alarm_woke_this_boot()) {
        return MCU_RESET_REASON_DEEP_SLEEP_ALARM;
    }
    #endif
    // What restarted the chip last (port/port_step.c), as a board reports it.
    extern uint8_t wasm_reset_cause(void);
    switch (wasm_reset_cause()) {
        case 1:
            return MCU_RESET_REASON_SOFTWARE;       // microcontroller.reset()
        case 2:
            return MCU_RESET_REASON_RESET_PIN;      // the RESET button
        case 3:
            return MCU_RESET_REASON_WATCHDOG;       // a watchdog in RESET mode not fed in time
        default:
            return MCU_RESET_REASON_POWER_ON;
    }
}
