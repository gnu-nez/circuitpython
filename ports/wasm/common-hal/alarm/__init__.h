// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
#pragma once

#include "common-hal/alarm/SleepMemory.h"
#include "common-hal/alarm/pin/PinAlarm.h"
#include "common-hal/alarm/time/TimeAlarm.h"

// Chip rules for waking from deep sleep (boards override in mpconfigboard.h):
//   WASM_ALARM_DEEP_SLEEP_PINS   bitmask of GPIOs that can wake the chip
//                                (ESP32-S2: the RTC GPIOs, 0-21)
//   WASM_ALARM_LEVEL_ONLY        1: PinAlarm(edge=True) is rejected (ESP32-S2)
//   WASM_ALARM_ESP32S2_PIN_RULES 1: reject more than one low pin together
//                                with more than one high pin (ext0 + ext1)
#ifndef WASM_ALARM_DEEP_SLEEP_PINS
#define WASM_ALARM_DEEP_SLEEP_PINS (~0ull)
#endif
#ifndef WASM_ALARM_LEVEL_ONLY
#define WASM_ALARM_LEVEL_ONLY (0)
#endif
#ifndef WASM_ALARM_ESP32S2_PIN_RULES
#define WASM_ALARM_ESP32S2_PIN_RULES (0)
#endif
// And the chip's (chips/<chip>/chip.h, through SleepMemory.h): CHIP_ALARM_DEEP_SLEEP_PIN_ALARMS_MAX, the most pin
// alarms deep sleep takes (the RP2350's four).

extern const alarm_sleep_memory_obj_t alarm_sleep_memory_obj;
extern void alarm_reset(void);

// Used by port/port_step.c to run deep sleep outside the VM.
bool wasm_alarm_deep_sleep_poll(void);   // true once an alarm has fired
void wasm_alarm_boot(bool from_deep_sleep);  // at the start of every boot
bool wasm_alarm_woke_this_boot(void);
const char *wasm_alarm_describe(char *buf, size_t len);

#if CIRCUITPY_ESPULP
// The wake alarm's storage, as the ESP port's (common-hal/alarm/__init__.h there): the ESP espulp chip layer's
// ULPAlarm.c records its wake alarm into it.
#include "bindings/espulp/ULPAlarm.h"
typedef union {
    espulp_ulpalarm_obj_t ulp_alarm;
} alarm_wake_alarm_union_t;
extern alarm_wake_alarm_union_t alarm_wake_alarm;
#endif
