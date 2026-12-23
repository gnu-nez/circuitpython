// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The main CPU's side of the ESP32-S2's ULP-RISC-V for the simulator: the ESP-IDF functions the ESP port's own espulp
// chip layer (ports/espressif/common-hal/espulp, compiled as it is) calls (shims/espulp), each doing to the
// co-processor (port/ulp_sim.c) what ESP-IDF's does to the chip: load into RTC slow memory (over 8144 bytes:
// ESP_ERR_INVALID_SIZE, as ulp_riscv_load_binary), run, halt, the ULP timer and its period; the sleep configuration and
// ULP wake-up recorded for the alarm module; an RTC interrupt handler (rtc_isr_register), which the co-processor's
// COCPU interrupt calls (wasm_rtc_isr_dispatch, from port/ulp_sim.c).
#include <stddef.h>
#include <string.h>
#include "esp32s2/ulp.h"
#include "ulp_riscv.h"
#include "esp_sleep.h"
#include "esp_private/rtc_ctrl.h"
#include "soc/rtc_cntl_reg.h"
#include "port/ulp_sim.h"

static intr_handler_t isr = NULL;
static void *isr_arg = NULL;
static uint32_t isr_mask = 0;
bool wasm_ulp_wakeup_enabled = false;        // esp_sleep_enable_ulp_wakeup: the co-processor may end a deep sleep

esp_err_t ulp_riscv_load_binary(const uint8_t *program_binary, size_t program_size_bytes) {
    if (program_binary == NULL) {
        return ESP_ERR_INVALID_ARG;
    }
    if (program_size_bytes > CONFIG_ULP_COPROC_RESERVE_MEM) {
        return ESP_ERR_INVALID_SIZE;
    }
    wasm_ulp_load(program_binary, program_size_bytes);
    return ESP_OK;
}

esp_err_t ulp_riscv_run(void) {
    wasm_ulp_start();
    return ESP_OK;
}

void ulp_riscv_halt(void) {
    wasm_ulp_stop();
}

void ulp_riscv_timer_stop(void) {
    CLEAR_PERI_REG_MASK(RTC_CNTL_ULP_CP_TIMER_REG, RTC_CNTL_ULP_CP_SLP_TIMER_EN);
}

void ulp_riscv_timer_resume(void) {
    SET_PERI_REG_MASK(RTC_CNTL_ULP_CP_TIMER_REG, RTC_CNTL_ULP_CP_SLP_TIMER_EN);
}

// As ESP-IDF's (components/ulp/ulp_common/ulp_common.c at 2b900d12): an index over 4 is ESP_ERR_INVALID_ARG on every
// chip; on the S2 (and S3) any valid index sets the one period (RTC_CNTL_ULP_CP_TIMER_1_REG's SLP_CYCLE).
esp_err_t ulp_set_wakeup_period(size_t period_index, uint32_t period_us) {
    if (period_index > 4) {
        return ESP_ERR_INVALID_ARG;
    }
    wasm_ulp_set_period(period_us);
    return ESP_OK;
}

esp_err_t esp_sleep_pd_config(esp_sleep_pd_domain_t domain, esp_sleep_pd_option_t option) {
    (void)domain;
    (void)option;
    return ESP_OK;
}

esp_err_t esp_sleep_enable_ulp_wakeup(void) {
    wasm_ulp_wakeup_enabled = true;
    return ESP_OK;
}

esp_err_t rtc_isr_register(intr_handler_t handler, void *handler_arg, uint32_t rtc_intr_mask, uint32_t flags) {
    (void)flags;
    isr = handler;
    isr_arg = handler_arg;
    isr_mask = rtc_intr_mask;
    return ESP_OK;
}

esp_err_t rtc_isr_deregister(intr_handler_t handler, void *handler_arg) {
    if (isr != handler || isr_arg != handler_arg) {
        return ESP_ERR_INVALID_STATE;
    }
    isr = NULL;
    return ESP_OK;
}

// The co-processor raised an RTC interrupt whose status bits are st: the handler registered for them runs.
void wasm_rtc_isr_dispatch(uint32_t st) {
    if (isr && (st & isr_mask)) {
        isr(isr_arg);
    }
}

// (supervisor/port.h's; the ULPAlarm interrupt calls it to wake the main task: the simulator's light-sleep poll and
// deep-sleep poll look at each frame, so there's nothing more to do.)
void port_wake_main_task_from_isr(void) {
}

// The FSM co-processor's main-CPU side, as ESP-IDF's (components/ulp/ulp_fsm/ulp.c at 2b900d12): ulp_load_binary takes
// a program with its header {magic 'ulp\\0', text_offset, text_size, data_size, bss_size}; shorter than the header, or
// sizes not adding up: ESP_ERR_INVALID_SIZE; a load address past the reserve: ESP_ERR_INVALID_ARG; a wrong magic:
// ESP_ERR_NOT_SUPPORTED; text and data to RTC slow memory at load_addr words, bss zeroed.  ulp_run(entry, in words).
typedef struct {
    uint32_t magic;
    uint16_t text_offset, text_size, data_size, bss_size;
} ulp_binary_header_t;

esp_err_t ulp_load_binary(uint32_t load_addr, const uint8_t *program_binary, size_t program_size) {
    size_t program_size_bytes = program_size * sizeof(uint32_t), load_addr_bytes = load_addr * sizeof(uint32_t);
    if (program_size_bytes < sizeof(ulp_binary_header_t)) {
        return ESP_ERR_INVALID_SIZE;
    }
    if (load_addr_bytes > CONFIG_ULP_COPROC_RESERVE_MEM) {
        return ESP_ERR_INVALID_ARG;
    }
    if (load_addr_bytes + program_size_bytes > CONFIG_ULP_COPROC_RESERVE_MEM) {
        return ESP_ERR_INVALID_SIZE;
    }
    ulp_binary_header_t header;
    memcpy(&header, program_binary, sizeof(header));
    if (header.magic != 0x00706c75) {
        return ESP_ERR_NOT_SUPPORTED;
    }
    size_t total = (size_t)header.text_offset + header.text_size + header.data_size;
    if (total != program_size_bytes) {
        return ESP_ERR_INVALID_SIZE;
    }
    size_t text_data = header.text_size + header.data_size;
    memcpy(wasm_rtc_slow_mem + load_addr_bytes, program_binary + header.text_offset, text_data);
    memset(wasm_rtc_slow_mem + load_addr_bytes + text_data, 0, header.bss_size);
    return ESP_OK;
}

esp_err_t ulp_run(uint32_t entry_point) {
    wasm_ulp_start_fsm(entry_point);
    return ESP_OK;
}

void ulp_timer_stop(void) {
    CLEAR_PERI_REG_MASK(RTC_CNTL_ULP_CP_TIMER_REG, RTC_CNTL_ULP_CP_SLP_TIMER_EN);
}
