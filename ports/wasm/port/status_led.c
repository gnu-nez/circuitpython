// The status LED (TODO L2): CircuitPython's own supervisor/shared/status_leds.c (the board's status NeoPixels or LED, as
// its mpconfigboard.h names them), driven as main.c and safe_mode.c drive it:
//   - cleared at the start (main.c 1002-1004);
//   - the start-up window's yellow, on for the first 125 ms of each 250 (safe_mode.c 69-110);
//   - off, and released for the program, while code.py runs;
//   - once it ends, while the board waits: green once (ALL_DONE), red twice for an unhandled exception (EXCEPTION:
//     anything but SystemExit, Ctrl-C's KeyboardInterrupt included, as pyexec.c), yellow three times in safe mode
//     (SAFE_MODE); each blink 100 ms on and 300 off, then 5 s, again (main.c 569-750; rgb_led_colors.h); none after a
//     deep sleep;
//   - white at the REPL (main.c 962-964).
// The cycle runs a step per idle frame (port_step.c's step_idle), as main.c's loop does between its sleeps.
#include <stdbool.h>
#include <stdint.h>
#include "supervisor/shared/status_leds.h"
#include "supervisor/shared/rgb_led_colors.h"
#include "supervisor/shared/tick.h"

#if CIRCUITPY_STATUS_LED
static bool _cycling, _active;
static uint32_t _color, _start, _blink_time, _total_time;

void wasm_status_led_clear(void) {
    status_led_init();
    new_status_color(BLACK);
    status_led_deinit();
}

void wasm_status_led_window_begin(void) {
    status_led_init();
}

void wasm_status_led_window_step(uint32_t elapsed_ms) {
    new_status_color((elapsed_ms % 250) < 125 ? SAFE_MODE : BLACK);
}

void wasm_status_led_window_end(void) {
    new_status_color(BLACK);
    status_led_deinit();
}

void wasm_status_led_stop(void) {
    if (_active) {
        new_status_color(BLACK);
        status_led_deinit();
        _active = false;
    }
    _cycling = false;
}

void wasm_status_led_program_ended(bool exception, bool safe_mode) {
    wasm_status_led_stop();
    uint8_t blinks;
    if (!exception) {
        _color = safe_mode ? SAFE_MODE : ALL_DONE;
        blinks = safe_mode ? SAFE_MODE_BLINKS : ALL_DONE_BLINKS;
    } else {
        _color = EXCEPTION;
        blinks = EXCEPTION_BLINKS;
    }
    uint32_t single = (OFF_ON_RATIO + 1) * BLINK_TIME_MS;
    _blink_time = single * blinks;
    _total_time = _blink_time + LED_SLEEP_TIME_MS;
    _start = supervisor_ticks_ms32();
    _cycling = true;
}

void wasm_status_led_step(void) {
    if (!_cycling) {
        return;
    }
    uint32_t single = (OFF_ON_RATIO + 1) * BLINK_TIME_MS;
    uint32_t tick_diff = supervisor_ticks_ms32() - _start;
    if (tick_diff < _blink_time) {
        uint32_t blink_diff = tick_diff % single;
        if (blink_diff >= BLINK_TIME_MS) {
            if (_active) {
                new_status_color(BLACK);
                status_led_deinit();
                _active = false;
            }
        } else if (!_active) {
            status_led_init();
            new_status_color(_color);
            _active = true;
        }
    } else if (tick_diff > _total_time) {
        _start = supervisor_ticks_ms32();
    } else if (_active) {
        new_status_color(BLACK);
        status_led_deinit();
        _active = false;
    }
}

void wasm_status_led_repl(void) {
    wasm_status_led_stop();
    status_led_init();
    new_status_color(REPL_RUNNING);
    status_led_deinit();
}
#else
// (A board without a status LED: nothing to show.)
void wasm_status_led_clear(void) {
}
void wasm_status_led_window_begin(void) {
}
void wasm_status_led_window_step(uint32_t elapsed_ms) {
    (void)elapsed_ms;
}
void wasm_status_led_window_end(void) {
}
void wasm_status_led_stop(void) {
}
void wasm_status_led_program_ended(bool exception, bool safe_mode) {
    (void)exception;
    (void)safe_mode;
}
void wasm_status_led_step(void) {
}
void wasm_status_led_repl(void) {
}
#endif
