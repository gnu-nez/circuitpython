// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// espidf's chip layer for the simulator, as the ESP port's (ports/espressif/common-hal/espidf/__init__.c): the PSRAM
// the board has (its psram_size_usable(): the chip's PSRAM, at most what the address space maps, less himem, which an
// ESP32-S2 hasn't: the MagTag's 2 MB is 2097152), and its errors with the ESP port's messages.
#include "py/runtime.h"
#include "bindings/espidf/__init__.h"

#ifndef WASM_ESP_PSRAM_SIZE
#define WASM_ESP_PSRAM_SIZE 0       // (no PSRAM, or not configured: the binding's 0)
#endif

size_t common_hal_espidf_get_total_psram(void) {
    return WASM_ESP_PSRAM_SIZE;
}

void raise_esp_error(esp_err_t err) {
    mp_rom_error_text_t msg = NULL;
    const mp_obj_type_t *exception_type = &mp_type_espidf_IDFError;
    switch (err) {
        case ESP_FAIL:
            msg = MP_ERROR_TEXT("Generic Failure");
            break;
        case ESP_ERR_NO_MEM:
            exception_type = &mp_type_espidf_MemoryError;
            msg = MP_ERROR_TEXT("Out of memory");
            break;
        case ESP_ERR_INVALID_ARG:
            msg = MP_ERROR_TEXT("Invalid argument");
            break;
        case ESP_ERR_INVALID_STATE:
            msg = MP_ERROR_TEXT("Invalid state");
            break;
        case ESP_ERR_INVALID_SIZE:
            msg = MP_ERROR_TEXT("Invalid size");
            break;
        default:
            mp_raise_msg_varg(exception_type, MP_ERROR_TEXT("Unknown error code %d"), err);
    }
    mp_raise_msg(exception_type, msg);
}

void cp_check_esp_error(esp_err_t err) {
    if (err != ESP_OK) {
        raise_esp_error(err);
    }
}
