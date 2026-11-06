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

enum { KIND_PIN = 1, KIND_TIME = 2 };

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
    return mp_const_none;
}

// ── deep sleep ──

void common_hal_alarm_set_deep_sleep_alarms(size_t n_alarms, const mp_obj_t *alarms,
    size_t n_dios, digitalio_digitalinout_obj_t **preserve_dios) {
    (void)n_dios;
    (void)preserve_dios;
    size_t low = 0, high = 0, times = 0;
    for (size_t i = 0; i < n_alarms; i++) {
        if (mp_obj_is_type(alarms[i], &alarm_pin_pinalarm_type)) {
            alarm_pin_pinalarm_obj_t *p = MP_OBJ_TO_PTR(alarms[i]);
            if (!((WASM_ALARM_DEEP_SLEEP_PINS >> p->pin->number) & 1)) {
                mp_raise_ValueError(MP_ERROR_TEXT("Can only alarm on RTC IO from deep sleep."));
            }
            if (p->value) {
                high++;
            } else {
                low++;
            }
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
    _n_deep = _convert(n_alarms, alarms, _deep);
}

bool wasm_alarm_deep_sleep_poll(void) {
    int i = _find_triggered(_deep, _n_deep);
    if (i < 0) {
        return false;
    }
    _wake = _deep[i];
    return true;
}

void wasm_alarm_boot(bool from_deep_sleep) {
    _woke_this_boot = from_deep_sleep;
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
