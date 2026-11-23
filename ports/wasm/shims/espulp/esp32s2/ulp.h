// The simulator's stand-in for ESP-IDF's esp32s2/ulp.h, and CircuitPython's ESP32-S2 ULP configuration
// (ports/espressif/esp-idf-config/sdkconfig-esp32s2.defaults: both types, 8144 bytes reserved).  The simulator has the
// RISC-V co-processor (port/ulp_sim.c); the FSM one is a later step, so CONFIG_ULP_COPROC_TYPE_FSM stays undefined and
// ULP(Architecture.FSM) takes the chip layer's own NotImplementedError branch until then.
#pragma once
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"
// (The configuration itself is on the command line, variants/browser/mpconfigvariant_modules.mk, as sdkconfig.h gives it
// to every file on the ESP port: ULPAlarm.c tests it without including this header.)
esp_err_t ulp_set_wakeup_period(size_t period_index, uint32_t period_us);
