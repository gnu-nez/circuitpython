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
    // (The ESP port's, case by case: ports/espressif/common-hal/espidf/__init__.c.  Until 2026-11-22 this had five of
    // its twelve messages and a fallback of its own; a camera's "not detected" (0x20001) is the Flash group's there.)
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
        case ESP_ERR_NOT_FOUND:
            msg = MP_ERROR_TEXT("Requested resource not found");
            break;
        case ESP_ERR_NOT_SUPPORTED:
            msg = MP_ERROR_TEXT("Operation or feature not supported");
            break;
        case ESP_ERR_TIMEOUT:
            msg = MP_ERROR_TEXT("Operation timed out");
            break;
        case ESP_ERR_INVALID_RESPONSE:
            msg = MP_ERROR_TEXT("Received response was invalid");
            break;
        case ESP_ERR_INVALID_CRC:
            msg = MP_ERROR_TEXT("CRC or checksum was invalid");
            break;
        case ESP_ERR_INVALID_VERSION:
            msg = MP_ERROR_TEXT("Version was invalid");
            break;
        case ESP_ERR_INVALID_MAC:
            msg = MP_ERROR_TEXT("MAC address was invalid");
            break;
    }
    if (msg) {
        mp_raise_msg(exception_type, msg);
    }

    const char *group = "ESP-IDF";

    // tests must be in descending order
    MP_STATIC_ASSERT(ESP_ERR_FLASH_BASE > ESP_ERR_MESH_BASE);
    MP_STATIC_ASSERT(ESP_ERR_MESH_BASE > ESP_ERR_ESPNOW_BASE);
    MP_STATIC_ASSERT(ESP_ERR_ESPNOW_BASE > ESP_ERR_WIFI_BASE);

    if (err >= ESP_ERR_FLASH_BASE) {
        group = "Flash";
    } else if (err >= ESP_ERR_MESH_BASE) {
        group = "Mesh";
    } else if (err >= ESP_ERR_ESPNOW_BASE) {
        group = "ESP-NOW";
    } else if (err >= ESP_ERR_WIFI_BASE) {
        group = "WiFi";
    }

    mp_raise_msg_varg(exception_type, MP_ERROR_TEXT("%s error 0x%x"), group, err);
}

void cp_check_esp_error(esp_err_t err) {
    if (err != ESP_OK) {
        raise_esp_error(err);
    }
}
