// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// ESP-IDF's TWAI driver for the simulator (shims/twai/driver/twai.h, hal/twai_ll.h), which the ESP port's own canio
// chip layer (ports/espressif/common-hal/canio, compiled as it is) calls.  The controller is a node on the CAN bus the
// boards of a session share (js/devices/can_bus.mjs): frames sent go to every other node (and back to this one when
// a frame asks for self-reception, as loopback's do); frames received pass the controller's acceptance filter, which
// the Listener programs (twai_ll_set_acc_filter: single filter; a standard ID in bits 31-21 with RTR at 20 and the
// first two data bytes below, an extended ID in bits 31-3 with RTR at 2; a set mask bit = don't care).  The driver's
// state rules as ESP-IDF's (installed, started; listen-only can't transmit); in normal mode a frame nobody
// acknowledges counts transmit errors, up to error-passive (128), as a controller's ACK errors do.
#include <string.h>
#include "driver/twai.h"
#include "hal/twai_ll.h"
#include "port/hw_imports.h"

twai_dev_t TWAI;
static bool installed = false, started = false;
static twai_mode_t mode = TWAI_MODE_NORMAL;
static uint32_t acc_code = 0, acc_mask = 0xffffffff;
static uint32_t tec = 0, rec = 0;

// A received frame as the host gives it: identifier (4, little-endian), flags (1: extd 1, rtr 2, self 4), dlc (1),
// data (8).
static bool accepted(uint32_t id, bool extd, bool rtr, const uint8_t *data) {
    uint32_t bits = extd ? (id << 3) | (rtr ? 1u << 2 : 0) : (id << 21) | (rtr ? 1u << 20 : 0) | ((uint32_t)data[0] << 8) | data[1];
    return ((bits ^ acc_code) & ~acc_mask) == 0;
}

esp_err_t twai_driver_install(const twai_general_config_t *g_config, const twai_timing_config_t *t_config, const twai_filter_config_t *f_config) {
    (void)t_config;
    if (installed) {
        return ESP_ERR_INVALID_STATE;
    }
    installed = true;
    started = false;
    mode = g_config->mode;
    acc_code = f_config->acceptance_code;
    acc_mask = f_config->acceptance_mask;
    tec = rec = 0;
    hw_twai_open(mode == TWAI_MODE_LISTEN_ONLY ? 1 : mode == TWAI_MODE_NO_ACK ? 2 : 0);
    return ESP_OK;
}

esp_err_t twai_driver_uninstall(void) {
    if (!installed || started) {
        return ESP_ERR_INVALID_STATE;
    }
    installed = false;
    hw_twai_close();
    return ESP_OK;
}

esp_err_t twai_start(void) {
    if (!installed || started) {
        return ESP_ERR_INVALID_STATE;
    }
    started = true;
    return ESP_OK;
}

esp_err_t twai_stop(void) {
    if (!installed || !started) {
        return ESP_ERR_INVALID_STATE;
    }
    started = false;
    return ESP_OK;
}

esp_err_t twai_transmit(const twai_message_t *message, TickType_t ticks_to_wait) {
    (void)ticks_to_wait;
    if (!installed || !started) {
        return ESP_ERR_INVALID_STATE;
    }
    if (mode == TWAI_MODE_LISTEN_ONLY) {
        return ESP_ERR_NOT_SUPPORTED;
    }
    uint32_t flags = (message->extd ? 1 : 0) | (message->rtr ? 2 : 0) | (message->self ? 4 : 0);
    uint32_t acked = hw_twai_send(message->identifier, flags, message->data_length_code, message->data);
    if (!acked && mode == TWAI_MODE_NORMAL && tec < 128) {
        tec += 8;
    } else if (acked && tec > 0) {
        tec -= 1;
    }
    return ESP_OK;
}

esp_err_t twai_receive(twai_message_t *message, TickType_t ticks_to_wait) {
    (void)ticks_to_wait;
    if (!installed || !started) {
        return ESP_ERR_INVALID_STATE;
    }
    uint8_t f[14];
    while (hw_twai_recv(f)) {
        uint32_t id = f[0] | (f[1] << 8) | (f[2] << 16) | ((uint32_t)f[3] << 24);
        bool extd = f[4] & 1, rtr = f[4] & 2;
        if (!accepted(id, extd, rtr, f + 6)) {
            continue;
        }
        memset(message, 0, sizeof(*message));
        message->identifier = id;
        message->extd = extd;
        message->rtr = rtr;
        message->data_length_code = f[5];
        memcpy(message->data, f + 6, 8);
        return ESP_OK;
    }
    return ESP_ERR_TIMEOUT;
}

esp_err_t twai_get_status_info(twai_status_info_t *status_info) {
    if (!installed) {
        return ESP_ERR_INVALID_STATE;
    }
    memset(status_info, 0, sizeof(*status_info));
    status_info->state = started ? TWAI_STATE_RUNNING : TWAI_STATE_STOPPED;
    status_info->tx_error_counter = tec;
    status_info->rx_error_counter = rec;
    status_info->msgs_to_rx = hw_twai_pending();
    return ESP_OK;
}

esp_err_t twai_initiate_recovery(void) {
    return installed ? ESP_OK : ESP_ERR_INVALID_STATE;
}

void twai_ll_enter_reset_mode(twai_dev_t *hw) {
    (void)hw;
}

void twai_ll_exit_reset_mode(twai_dev_t *hw) {
    (void)hw;
}

void twai_ll_set_acc_filter(twai_dev_t *hw, uint32_t code, uint32_t mask, bool single_filter) {
    (void)hw;
    (void)single_filter;
    acc_code = code;
    acc_mask = mask;
}
