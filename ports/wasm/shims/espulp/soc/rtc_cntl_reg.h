// The simulator's stand-in for ESP-IDF's soc/rtc_cntl_reg.h (the ESP32-S2's: components/soc/esp32s2/register/soc/
// rtc_cntl_reg.h at 2b900d12), with the registers and bits the espulp chip layer uses, and ESP-IDF's register macros
// (soc/soc.h's) going to the simulator's register model (port/ulp_sim.c), the one the co-processor uses too: in the
// firmware these addresses would be the WASM memory's own bytes.
#pragma once
#include <stdint.h>
#include "port/ulp_sim.h"
#ifndef BIT
#define BIT(n) (1UL << (n))
#endif
#define DR_REG_RTCCNTL_BASE           0x3f408000
#define RTC_CNTL_STATE0_REG           (DR_REG_RTCCNTL_BASE + 0x0018)
#define RTC_CNTL_SW_CPU_INT           (BIT(0))
#define RTC_CNTL_INT_ENA_REG          (DR_REG_RTCCNTL_BASE + 0x0040)
#define RTC_CNTL_COCPU_INT_ENA        (BIT(13))
#define RTC_CNTL_ULP_CP_INT_ENA       (BIT(5))
#define RTC_CNTL_INT_RAW_REG          (DR_REG_RTCCNTL_BASE + 0x0044)
#define RTC_CNTL_COCPU_INT_RAW        (BIT(13))
#define RTC_CNTL_ULP_CP_INT_RAW       (BIT(5))
#define RTC_CNTL_INT_ST_REG           (DR_REG_RTCCNTL_BASE + 0x0048)
#define RTC_CNTL_COCPU_INT_ST         (BIT(13))
#define RTC_CNTL_ULP_CP_INT_ST        (BIT(5))
#define RTC_CNTL_ULP_CP_TIMER_REG     (DR_REG_RTCCNTL_BASE + 0x00F8)
#define RTC_CNTL_ULP_CP_SLP_TIMER_EN  (BIT(31))
#define RTC_CNTL_COCPU_CTRL_REG       (DR_REG_RTCCNTL_BASE + 0x0100)
#define RTC_CNTL_COCPU_DONE           (BIT(25))
#define RTC_CNTL_COCPU_SHUT_RESET_EN  (BIT(22))
#define REG_READ(r)                   wasm_rtc_reg_read((uint32_t)(r))
#define REG_WRITE(r, v)               wasm_rtc_reg_write((uint32_t)(r), (uint32_t)(v))
#define REG_SET_BIT(r, b)             REG_WRITE((r), REG_READ(r) | (uint32_t)(b))
#define REG_CLR_BIT(r, b)             REG_WRITE((r), REG_READ(r) & ~(uint32_t)(b))
#define GET_PERI_REG_MASK(r, m)       (REG_READ(r) & (uint32_t)(m))
#define SET_PERI_REG_MASK(r, m)       REG_SET_BIT((r), (m))
#define CLEAR_PERI_REG_MASK(r, m)     REG_CLR_BIT((r), (m))
