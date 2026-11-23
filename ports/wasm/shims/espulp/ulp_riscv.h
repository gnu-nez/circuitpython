// The simulator's stand-in for ESP-IDF's ulp_riscv.h (components/ulp/ulp_riscv/include): the main CPU's side, as the
// espulp chip layer calls it; port/espulp_sim.c over the co-processor (port/ulp_sim.c).
#pragma once
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"
esp_err_t ulp_riscv_load_binary(const uint8_t *program_binary, size_t program_size_bytes);
esp_err_t ulp_riscv_run(void);
void ulp_riscv_halt(void);
void ulp_riscv_timer_stop(void);
void ulp_riscv_timer_resume(void);
