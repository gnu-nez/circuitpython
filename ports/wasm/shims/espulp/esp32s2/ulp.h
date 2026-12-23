// The simulator's stand-in for ESP-IDF's esp32s2/ulp.h, and CircuitPython's ESP32-S2 ULP configuration
// (ports/espressif/esp-idf-config/sdkconfig-esp32s2.defaults: both types, 8144 bytes reserved).  The simulator has the
// RISC-V co-processor (port/ulp_sim.c); and the FSM one (port/ulp_fsm_core.c), both, as
// CircuitPython's configuration enables.
#pragma once
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"
// (The configuration itself is on the command line, variants/browser/mpconfigvariant_modules.mk, as sdkconfig.h gives it
// to every file on the ESP port: ULPAlarm.c tests it without including this header.)
esp_err_t ulp_set_wakeup_period(size_t period_index, uint32_t period_us);
// The FSM co-processor's main-CPU side (ESP-IDF's ulp_fsm/ulp.c; port/espulp_sim.c).
esp_err_t ulp_load_binary(uint32_t load_addr, const uint8_t *program_binary, size_t program_size);
esp_err_t ulp_run(uint32_t entry_point);
void ulp_timer_stop(void);
