// The harness's stand-in for ESP-IDF's soc/soc.h: BIT and the S2's register bases (reg_base.h, vendored), assert (which
// ulp.h uses, on the chip's build reached through other headers), and SOC_RTC_DATA_LOW as the harness's memory, so that
// ESP-IDF's own RTC_SLOW_MEM ((uint32_t*) SOC_RTC_DATA_LOW, ulp_common_defs.h) is it rather than the chip's 0x50000000.
#pragma once
#include <stdint.h>
#include <assert.h>
#include "soc/reg_base.h"
#ifndef BIT
#define BIT(n) (1UL << (n))
#endif
extern uint32_t fsm_test_rtc_slow_mem[];
#define SOC_RTC_DATA_LOW ((uintptr_t)fsm_test_rtc_slow_mem)
