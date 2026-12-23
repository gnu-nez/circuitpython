// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// alarm for the WASM port.
//
// Deep sleep works like it does on the chip: code.py ends, the "chip" waits
// for an alarm, then boots again with a fresh VM.  alarm.wake_alarm says what
// woke it, microcontroller.cpu.reset_reason is DEEP_SLEEP_ALARM, and
// alarm.sleep_memory is kept.  Everything outside the chip (the e-paper image,
// the accelerometer's configuration) lives in the JS device models and so
// survives, as on real hardware.  port/port_step.c runs the sleep between
// boots, so the alarms are kept here as plain data, not Python objects.
//
// Light sleep pauses the VM at the call (port/vm_abort.c) and resumes it
// with the alarm that fired; called from Python that C called, it blocks.
//
// Chip rules (which pins can wake the chip, level-only pins, the ESP32-S2's
// ext0/ext1 limits) come from WASM_ALARM_* in the board's mpconfigboard.h.

#include <stdio.h>
#include <string.h>

#include "py/mphal.h"
#include "py/runtime.h"
#include "py/objtuple.h"
#include "shared-bindings/alarm/__init__.h"
#include "shared-bindings/alarm/SleepMemory.h"
#include "shared-bindings/alarm/pin/PinAlarm.h"
#include "shared-bindings/alarm/time/TimeAlarm.h"
#include "shared-bindings/digitalio/DigitalInOut.h"
#if CIRCUITPY_ALARM_TOUCH
#include "shared-bindings/alarm/touch/TouchAlarm.h"
#endif
#include "shared-bindings/microcontroller/Pin.h"
#include "shared-bindings/time/__init__.h"
#include "common-hal/microcontroller/Pin.h"
#include "supervisor/background_callback.h"
#include "port/hw_imports.h"
#include "port/port_memory.h"
#include "port/constants.h"

const alarm_sleep_memory_obj_t alarm_sleep_memory_obj = {
    .base = { .type = &alarm_sleep_memory_type },
};

// ── alarms as plain data ──

#ifndef WASM_INPUT_ONLY_PINS
#define WASM_INPUT_ONLY_PINS (0)       // pins the chip can't drive (so can't hold)
#endif

enum { KIND_PIN = 1, KIND_TIME = 2, KIND_TOUCH = 3, KIND_ULP = 4 };

#if CIRCUITPY_ESPULP
// espulp's ULPAlarm (the ESP port's own chip layer, ports/espressif/common-hal/espulp/ULPAlarm.c), hooked in where the
// ESP port's alarm module calls it: set, reset, the trigger (the co-processor's interrupt, ulp_interrupt's woke_up; in
// deep sleep its wake-up, esp_sleep_enable_ulp_wakeup), the wake alarm, the preparation for deep sleep.  The
// co-processor (port/ulp_sim.c) keeps running while the main CPU sleeps.
#include "port/ulp_sim.h"
alarm_wake_alarm_union_t alarm_wake_alarm;
#endif

typedef struct {
    uint8_t kind;
    uint8_t pin;
    bool value;
    bool edge;
    bool pull;
    bool last_level;
    mp_float_t monotonic_time;
} wasm_alarm_t;

#define MAX_ALARMS 16

static wasm_alarm_t _deep[MAX_ALARMS];
static size_t _n_deep;
static wasm_alarm_t _light[MAX_ALARMS];
static size_t _n_light;
static wasm_alarm_t _wake;          // the alarm that ended the last deep sleep
static bool _wake_pending;          // _wake not yet given to Python this boot
static bool _woke_this_boot;
static bool _usb_power = true;      // powered over USB (CircuitPython "pretends" to deep sleep), or on battery

// The board's power (wasm_set_power, from the host): 1 USB, 0 battery.
__attribute__((export_name("wasm_set_power")))
void wasm_set_power(uint32_t usb) {
    _usb_power = usb != 0;
}

// Through a chip reset (port/chip_reset.c): the board's power always (a physical condition, not the chip's state);
// on a deep-sleep wake the alarm that woke it, so alarm.wake_alarm and the reset reason say so after boot.
void wasm_alarm_keep_regions(void (*keep)(const void *, size_t), bool wake) {
    keep(&_usb_power, sizeof(_usb_power));
    if (wake) {
        keep(&_wake, sizeof(_wake));
        keep(&_wake_pending, sizeof(_wake_pending));
        keep(&_woke_this_boot, sizeof(_woke_this_boot));
    }
}

bool wasm_alarm_usb_power(void) {
    return _usb_power;
}

// The chip goes to sleep: every pin is reset to the chip's reset state, but
// for the held ones (preserve_dios) and never-reset ones (the display's).
// (Over USB, CircuitPython only pretends to sleep, but its clean-up after
// code.py resets the pins the same way.)
void wasm_alarm_enter_deep_sleep(void) {
    release_all_pins_for_sleep();
    #if CIRCUITPY_ESPULP
    espulp_ulpalarm_prepare_for_deep_sleep();   // (the interrupt off, the co-processor's wake-up on)
    (void)wasm_ulp_take_wake();                 // (a signal from before the sleep doesn't end it)
    #endif
}

// The chip wakes from a real deep sleep (on battery): it resets, so the holds
// go and those pins are reset too.  Over USB nothing resets: they stay held.
void wasm_alarm_wake_reset(void) {
    if (!_usb_power) {
        pin_release_holds();
    }
}

MP_REGISTER_ROOT_POINTER(mp_obj_t wasm_light_sleep_alarms);

static mp_float_t _monotonic(void) {
    return (mp_float_t)common_hal_time_monotonic_ms() / 1000;
}

static bool _pin_level(uint8_t pin) {
    hw_pin_update(pin);                 // let device models catch up first
    uint8_t *slot = gpio_slot(pin);
    return slot[GPIO_VALUE] != 0;
}

static size_t _convert(size_t n_alarms, const mp_obj_t *alarms, wasm_alarm_t *out) {
    if (n_alarms > MAX_ALARMS) {
        mp_raise_ValueError(MP_ERROR_TEXT("Too many alarms"));
    }
    for (size_t i = 0; i < n_alarms; i++) {
        wasm_alarm_t *a = &out[i];
        memset(a, 0, sizeof(*a));
        if (mp_obj_is_type(alarms[i], &alarm_pin_pinalarm_type)) {
            alarm_pin_pinalarm_obj_t *p = MP_OBJ_TO_PTR(alarms[i]);
            a->kind = KIND_PIN;
            a->pin = p->pin->number;
            a->value = p->value;
            a->edge = p->edge;
            a->pull = p->pull;
            a->last_level = _pin_level(a->pin);
        } else if (mp_obj_is_type(alarms[i], &alarm_time_timealarm_type)) {
            alarm_time_timealarm_obj_t *t = MP_OBJ_TO_PTR(alarms[i]);
            a->kind = KIND_TIME;
            a->monotonic_time = t->monotonic_time;
        #if CIRCUITPY_ALARM_TOUCH
        } else if (mp_obj_is_type(alarms[i], &alarm_touch_touchalarm_type)) {
            alarm_touch_touchalarm_obj_t *t = MP_OBJ_TO_PTR(alarms[i]);
            a->kind = KIND_TOUCH;
            a->pin = t->pin->number;
        #endif
        #if CIRCUITPY_ESPULP
        } else if (mp_obj_is_type(alarms[i], &espulp_ulpalarm_type)) {
            a->kind = KIND_ULP;
        #endif
        } else {
            mp_raise_TypeError_varg(MP_ERROR_TEXT("Expected an %q"), MP_QSTR_Alarm);
        }
    }
    return n_alarms;
}

// Index of the first alarm that has fired, or -1.
static int _find_triggered(wasm_alarm_t *alarms, size_t n) {
    mp_float_t now = _monotonic();
    for (size_t i = 0; i < n; i++) {
        wasm_alarm_t *a = &alarms[i];
        if (a->kind == KIND_TIME) {
            if (now >= a->monotonic_time) {
                return i;
            }
        } else if (a->kind == KIND_PIN) {
            bool level = _pin_level(a->pin);
            bool fired = a->edge ? (level == a->value && a->last_level != a->value)
                                 : (level == a->value);
            a->last_level = level;
            if (fired) {
                return i;
            }
        } else if (a->kind == KIND_TOUCH) {
            if (hw_touch_state(a->pin)) {
                return i;
            }
        #if CIRCUITPY_ESPULP
        } else if (a->kind == KIND_ULP) {
            if (espulp_ulpalarm_woke_this_cycle() || (wasm_ulp_wakeup_enabled && wasm_ulp_take_wake())) {
                return i;
            }
        #endif
        }
    }
    return -1;
}

static mp_obj_t _alarm_object(const wasm_alarm_t *a) {
    if (a->kind == KIND_PIN) {
        alarm_pin_pinalarm_obj_t *p = mp_obj_malloc(alarm_pin_pinalarm_obj_t, &alarm_pin_pinalarm_type);
        p->pin = mcu_pin_by_number(a->pin);
        p->value = a->value;
        p->edge = a->edge;
        p->pull = a->pull;
        return MP_OBJ_FROM_PTR(p);
    }
    if (a->kind == KIND_TIME) {
        alarm_time_timealarm_obj_t *t = mp_obj_malloc(alarm_time_timealarm_obj_t, &alarm_time_timealarm_type);
        t->monotonic_time = a->monotonic_time;
        return MP_OBJ_FROM_PTR(t);
    }
    #if CIRCUITPY_ALARM_TOUCH
    if (a->kind == KIND_TOUCH) {
        alarm_touch_touchalarm_obj_t *t = mp_obj_malloc(alarm_touch_touchalarm_obj_t, &alarm_touch_touchalarm_type);
        t->pin = mcu_pin_by_number(a->pin);
        return MP_OBJ_FROM_PTR(t);
    }
    #endif
    #if CIRCUITPY_ESPULP
    if (a->kind == KIND_ULP) {
        return espulp_ulpalarm_record_wake_alarm();
    }
    #endif
    return mp_const_none;
}

// ── deep sleep ──

void common_hal_alarm_set_deep_sleep_alarms(size_t n_alarms, const mp_obj_t *alarms,
    size_t n_dios, digitalio_digitalinout_obj_t **preserve_dios) {
    // preserve_dios: as the ESP32-S2's CircuitPython does
    // (digitalio_digitalinout_preserve_for_deep_sleep, preserve_pin_number),
    // each DigitalInOut's pin is held: its state (an output's level, an
    // input's pull) is latched through the sleep, and every other pin is reset
    // as the chip sleeps (wasm_alarm_enter_deep_sleep).  A deinitialised one
    // is skipped, and so is an input-only pin, which the chip can't hold.
    // Over USB (pretend sleep) the holds last into the next run, until the
    // pin is reset (a DigitalInOut on it deinitialised) or the chip is; after
    // a real deep sleep the chip resets, and they go.
    for (size_t i = 0; i < n_dios; i++) {
        if (common_hal_digitalio_digitalinout_deinited(preserve_dios[i])) {
            continue;
        }
        uint8_t p = preserve_dios[i]->pin->number;
        if (p >= 64 || ((WASM_INPUT_ONLY_PINS >> p) & 1)) {
            continue;
        }
        hold_pin_number(p);
    }
    size_t times = 0;
    #ifdef CHIP_ALARM_DEEP_SLEEP_PIN_ALARMS_MAX
    size_t pins = 0;
    #endif
    #if WASM_ALARM_ESP32S2_PIN_RULES
    size_t low = 0, high = 0;           // for the ESP32-S2's rule below (the MagTag)
    #endif
    for (size_t i = 0; i < n_alarms; i++) {
        if (mp_obj_is_type(alarms[i], &alarm_pin_pinalarm_type)) {
            alarm_pin_pinalarm_obj_t *p = MP_OBJ_TO_PTR(alarms[i]);
            if (!((WASM_ALARM_DEEP_SLEEP_PINS >> p->pin->number) & 1)) {
                mp_raise_ValueError(MP_ERROR_TEXT("Can only alarm on RTC IO from deep sleep."));
            }
            #ifdef CHIP_ALARM_DEEP_SLEEP_PIN_ALARMS_MAX
            if (++pins > CHIP_ALARM_DEEP_SLEEP_PIN_ALARMS_MAX) {
                mp_raise_ValueError_varg(MP_ERROR_TEXT("Too many %q"), MP_QSTR_PinAlarm);
            }
            #endif
            #if WASM_ALARM_ESP32S2_PIN_RULES
            if (p->value) {
                high++;
            } else {
                low++;
            }
            #endif
        } else if (mp_obj_is_type(alarms[i], &alarm_time_timealarm_type)) {
            if (++times > 1) {
                mp_raise_ValueError(MP_ERROR_TEXT("Only one alarm.time alarm can be set."));
            }
        }
    }
    #if WASM_ALARM_ESP32S2_PIN_RULES
    if (low > 1 && high > 1) {
        mp_raise_ValueError(MP_ERROR_TEXT("Can only alarm on one low pin while others alarm high from deep sleep."));
    }
    #endif
    #if CIRCUITPY_ESPULP
    espulp_ulpalarm_set_alarm(true, n_alarms, alarms);      // ("Only one ULPAlarm can be set.")
    #endif
    _n_deep = _convert(n_alarms, alarms, _deep);
}

bool wasm_alarm_deep_sleep_poll(void) {
    #if CIRCUITPY_ESPULP
    wasm_ulp_task();                            // (no background tasks while the main CPU sleeps; the co-processor runs on)
    #endif
    int i = _find_triggered(_deep, _n_deep);
    if (i < 0) {
        return false;
    }
    _wake = _deep[i];
    return true;
}

void wasm_alarm_boot(bool from_deep_sleep) {
    // On battery the chip really slept, so it resets: reset_reason is
    // DEEP_SLEEP_ALARM.  Over USB it only pretended, so the reset reason stays
    // what it was; either way alarm.wake_alarm says what woke it.
    _woke_this_boot = from_deep_sleep && !_usb_power;
    _wake_pending = from_deep_sleep;
}

bool wasm_alarm_woke_this_boot(void) {
    return _woke_this_boot;
}

const char *wasm_alarm_describe(char *buf, size_t len) {
    size_t used = 0;
    buf[0] = '\0';
    for (size_t i = 0; i < _n_deep && used < len; i++) {
        const wasm_alarm_t *a = &_deep[i];
        int n = (a->kind == KIND_PIN)
            ? snprintf(buf + used, len - used, "%sGPIO%u %s", i ? ", " : "", a->pin, a->value ? "high" : "low")
            : (a->kind == KIND_TOUCH)
            ? snprintf(buf + used, len - used, "%stouch on GPIO%u", i ? ", " : "", a->pin)
            : snprintf(buf + used, len - used, "%sTimeAlarm in %.1f s", i ? ", " : "",
                (double)(a->monotonic_time - _monotonic()));
        used += n > 0 ? (size_t)n : 0;
    }
    return buf;
}

MP_NORETURN void common_hal_alarm_enter_deep_sleep(void) {
    // The port never calls this: port/port_step.c handles DeepSleepRequest.
    for (;;) {
    }
}

void common_hal_alarm_pretending_deep_sleep(void) {
}

void common_hal_alarm_clear_pin_preservations(void) {
}

mp_obj_t common_hal_alarm_record_wake_alarm(void) {
    if (!_wake_pending) {
        return mp_const_none;
    }
    _wake_pending = false;
    return _alarm_object(&_wake);
}

bool common_hal_alarm_woken_from_sleep(void) {
    return _woke_this_boot;
}

void common_hal_alarm_gc_collect(void) {
}

void alarm_reset(void) {
    #if CIRCUITPY_ESPULP
    espulp_ulpalarm_reset();
    #endif
    _n_deep = 0;
    _n_light = 0;
    MP_STATE_VM(wasm_light_sleep_alarms) = MP_OBJ_NULL;
}

// ── light sleep ──

extern bool wasm_vm_pause_call(mp_obj_t callee, mp_obj_t (*poll)(void));

static mp_obj_t _light_sleep_poll(void) {
    int i = _find_triggered(_light, _n_light);
    if (i < 0) {
        return MP_OBJ_NULL;
    }
    mp_obj_tuple_t *alarms = MP_OBJ_TO_PTR(MP_STATE_VM(wasm_light_sleep_alarms));
    mp_obj_t fired = alarms->items[i];
    MP_STATE_VM(wasm_light_sleep_alarms) = MP_OBJ_NULL;
    shared_alarm_save_wake_alarm(fired);
    return fired;
}

static mp_obj_t _light_sleep_fn(void) {
    extern const mp_obj_module_t alarm_module;
    mp_map_elem_t *e = mp_map_lookup(&alarm_module.globals->map,
        MP_OBJ_NEW_QSTR(MP_QSTR_light_sleep_until_alarms), MP_MAP_LOOKUP);
    return e ? e->value : mp_const_none;
}

mp_obj_t common_hal_alarm_light_sleep_until_alarms(size_t n_alarms, const mp_obj_t *alarms) {
    #if CIRCUITPY_ESPULP
    espulp_ulpalarm_set_alarm(false, n_alarms, alarms);     // (the co-processor's interrupt registered)
    #endif
    _n_light = _convert(n_alarms, alarms, _light);
    MP_STATE_VM(wasm_light_sleep_alarms) = mp_obj_new_tuple(n_alarms, alarms);
    // Called straight from code.py's frames: pause there, so the browser keeps
    // running (and can deliver the button press we may be waiting for).
    wasm_vm_pause_call(_light_sleep_fn(), _light_sleep_poll);
    // Couldn't pause (Python called from C): wait here.
    for (;;) {
        mp_obj_t fired = _light_sleep_poll();
        if (fired != MP_OBJ_NULL) {
            return fired;
        }
        RUN_BACKGROUND_TASKS;
        mp_handle_pending(true);
    }
}
