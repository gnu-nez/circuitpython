// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// rtc for the WASM port.  Like an ESP32-S2 whose time hasn't been set, the
// clock starts at 2000-01-01 00:00:00 at power-on and keeps counting through
// deep sleep (the port's supervisor ticks count from power-on and run on
// across deep-sleep restarts).  rtc.RTC().datetime = ... sets it, as NTP or
// a guide's network time would; a JS host can set it too (wasm_rtc_set_unix,
// e.g. from the computer's clock).

#include "py/obj.h"
#include "shared/timeutils/timeutils.h"
#include "shared-bindings/rtc/RTC.h"
#include "shared-bindings/time/__init__.h"
#include "common-hal/rtc/RTC.h"

static int64_t _offset_s;        // board time (seconds since 2000) minus seconds since power-on
static int _calibration;

static int64_t _since_power_on_s(void) {
    return (int64_t)(common_hal_time_monotonic_ms() / 1000);
}

// A chip reset (port/chip_reset.c): the board's time where the chip keeps it, and the offset where the chip keeps that.
int64_t wasm_rtc_board_time_s(void) {
    return _since_power_on_s() + _offset_s;
}
void wasm_rtc_set_board_time_s(int64_t s) {
    _offset_s = s - _since_power_on_s();
}
void *wasm_rtc_offset_region(size_t *n) {
    *n = sizeof(_offset_s);
    return &_offset_s;
}

void common_hal_rtc_get_time(timeutils_struct_time_t *tm) {
    int64_t s = _since_power_on_s() + _offset_s;
    timeutils_seconds_since_2000_to_struct_time(s < 0 ? 0 : (mp_uint_t)s, tm);
}

void common_hal_rtc_set_time(timeutils_struct_time_t *tm) {
    int64_t s = timeutils_seconds_since_2000(tm->tm_year, tm->tm_mon, tm->tm_mday,
        tm->tm_hour, tm->tm_min, tm->tm_sec);
    _offset_s = s - _since_power_on_s();
}

int common_hal_rtc_get_calibration(void) {
    return _calibration;
}

void common_hal_rtc_set_calibration(int calibration) {
    _calibration = calibration;      // accepted and kept; the simulated clock doesn't drift
}

__attribute__((export_name("wasm_rtc_set_unix")))
void wasm_rtc_set_unix(uint32_t seconds) {
    const int64_t unix_2000 = 946684800;
    _offset_s = (int64_t)seconds - unix_2000 - _since_power_on_s();
}
