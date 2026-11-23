// The simulator's stand-in for ESP-IDF's esp_private/rtc_ctrl.h: an RTC interrupt handler, registered for a mask of
// RTC_CNTL_INT_ST_REG's bits (port/espulp_sim.c; the co-processor raises COCPU_INT: port/ulp_sim.c).
#pragma once
#include <stdint.h>
#include "esp_err.h"
typedef void (*intr_handler_t)(void *arg);
esp_err_t rtc_isr_register(intr_handler_t handler, void *handler_arg, uint32_t rtc_intr_mask, uint32_t flags);
esp_err_t rtc_isr_deregister(intr_handler_t handler, void *handler_arg);
