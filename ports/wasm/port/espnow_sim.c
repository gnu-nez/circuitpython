// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// ESP-NOW for the simulator (shims/espnow/esp_now.h, ESP-IDF's, unchanged), which the ESP port's own espnow chip layer
// (ports/espressif/common-hal/espnow, compiled as it is) calls, with ESP-IDF's rules: a send needs its destination
// added as a peer, the broadcast address too (ESP_ERR_ESPNOW_NOT_FOUND); NULL sends to every peer; at most 250 bytes;
// at most 20 peers (ESP_ERR_ESPNOW_FULL); a peer added twice: ESP_ERR_ESPNOW_EXIST.  Frames go over the air the boards
// of a realm share (js/devices/espnow_air.mjs), by the radio's MAC (port/simnet.c: the per-port identity); the send
// callback's status is success when a board got the frame; received frames reach the receive callback from the
// background task (wasm_espnow_task, port/vm_abort.c), as the Wi-Fi task delivers them on a board.  Also the three
// Wi-Fi radio functions the chip layer calls, over the radio state the wifi stand-in shares.
#include <string.h>
#include "py/runtime.h"
#include "esp_now.h"
#include "shared-bindings/wifi/__init__.h"
#include "port/hw_imports.h"

extern bool wasm_radio_enabled;
extern uint8_t wasm_radio_mac[6];
extern bool wasm_radio_mac_set;

// The radio as Wi-Fi's start-up leaves it, which the chip layer's calls imply (on a board ESP-NOW starts Wi-Fi, and the
// radio's MAC is the hardware's whether or not a program imports wifi): the wifi stand-in, imported if no program has
// yet, publishes the radio's state and MAC (its one source: the per-port identity, or the run's own).
static void ensure_radio(void) {
    if (!wasm_radio_mac_set) {
        mp_import_name(MP_QSTR_wifi, mp_const_none, MP_OBJ_NEW_SMALL_INT(0));
    }
}

wifi_radio_obj_t common_hal_wifi_radio_obj;

void common_hal_wifi_init(bool user_initiated) {
    (void)user_initiated;
    ensure_radio();
}

bool common_hal_wifi_radio_get_enabled(wifi_radio_obj_t *self) {
    (void)self;
    ensure_radio();
    return wasm_radio_enabled;
}

void common_hal_wifi_radio_set_enabled(wifi_radio_obj_t *self, bool enabled) {
    (void)self;
    wasm_radio_enabled = enabled;
}

static bool inited = false;
static esp_now_recv_cb_t recv_cb = NULL;
static esp_now_send_cb_t send_cb = NULL;
static esp_now_peer_info_t peers[ESP_NOW_MAX_TOTAL_PEER_NUM];
static size_t npeers = 0;

static esp_now_peer_info_t *find_peer(const uint8_t *mac) {
    for (size_t i = 0; i < npeers; i++) {
        if (memcmp(peers[i].peer_addr, mac, ESP_NOW_ETH_ALEN) == 0) {
            return &peers[i];
        }
    }
    return NULL;
}

esp_err_t esp_now_init(void) {
    ensure_radio();
    inited = true;
    npeers = 0;
    hw_espnow_open(wasm_radio_mac);
    return ESP_OK;
}

esp_err_t esp_now_deinit(void) {
    inited = false;
    recv_cb = NULL;
    send_cb = NULL;
    hw_espnow_close();
    return ESP_OK;
}

esp_err_t esp_now_register_recv_cb(esp_now_recv_cb_t cb) {
    if (!inited) {
        return ESP_ERR_ESPNOW_NOT_INIT;
    }
    recv_cb = cb;
    return ESP_OK;
}

esp_err_t esp_now_unregister_recv_cb(void) {
    recv_cb = NULL;
    return inited ? ESP_OK : ESP_ERR_ESPNOW_NOT_INIT;
}

esp_err_t esp_now_register_send_cb(esp_now_send_cb_t cb) {
    if (!inited) {
        return ESP_ERR_ESPNOW_NOT_INIT;
    }
    send_cb = cb;
    return ESP_OK;
}

esp_err_t esp_now_unregister_send_cb(void) {
    send_cb = NULL;
    return inited ? ESP_OK : ESP_ERR_ESPNOW_NOT_INIT;
}

static void send_one(const uint8_t *dest, const uint8_t *data, size_t len) {
    uint32_t got = hw_espnow_send(dest, data, len);
    if (send_cb) {
        wifi_tx_info_t info;
        memset(&info, 0, sizeof(info));
        info.des_addr = (uint8_t *)dest;
        info.src_addr = wasm_radio_mac;
        send_cb(&info, got ? ESP_NOW_SEND_SUCCESS : ESP_NOW_SEND_FAIL);
    }
}

esp_err_t esp_now_send(const uint8_t *peer_addr, const uint8_t *data, size_t len) {
    if (!inited) {
        return ESP_ERR_ESPNOW_NOT_INIT;
    }
    if (len > ESP_NOW_MAX_DATA_LEN || (len > 0 && data == NULL)) {
        return ESP_ERR_ESPNOW_ARG;
    }
    if (peer_addr == NULL) {
        for (size_t i = 0; i < npeers; i++) {
            send_one(peers[i].peer_addr, data, len);
        }
        return ESP_OK;
    }
    if (!find_peer(peer_addr)) {
        return ESP_ERR_ESPNOW_NOT_FOUND;
    }
    send_one(peer_addr, data, len);
    return ESP_OK;
}

esp_err_t esp_now_add_peer(const esp_now_peer_info_t *peer) {
    if (!inited) {
        return ESP_ERR_ESPNOW_NOT_INIT;
    }
    if (peer == NULL) {
        return ESP_ERR_ESPNOW_ARG;
    }
    if (find_peer(peer->peer_addr)) {
        return ESP_ERR_ESPNOW_EXIST;
    }
    if (npeers >= ESP_NOW_MAX_TOTAL_PEER_NUM) {
        return ESP_ERR_ESPNOW_FULL;
    }
    peers[npeers++] = *peer;
    return ESP_OK;
}

esp_err_t esp_now_del_peer(const uint8_t *peer_addr) {
    if (!inited) {
        return ESP_ERR_ESPNOW_NOT_INIT;
    }
    esp_now_peer_info_t *p = find_peer(peer_addr);
    if (!p) {
        return ESP_ERR_ESPNOW_NOT_FOUND;
    }
    *p = peers[--npeers];
    return ESP_OK;
}

esp_err_t esp_now_mod_peer(const esp_now_peer_info_t *peer) {
    if (!inited) {
        return ESP_ERR_ESPNOW_NOT_INIT;
    }
    esp_now_peer_info_t *p = peer ? find_peer(peer->peer_addr) : NULL;
    if (!p) {
        return ESP_ERR_ESPNOW_NOT_FOUND;
    }
    *p = *peer;
    return ESP_OK;
}

esp_err_t esp_now_set_pmk(const uint8_t *pmk) {
    (void)pmk;
    return inited ? ESP_OK : ESP_ERR_ESPNOW_NOT_INIT;
}

esp_err_t esp_now_set_peer_rate_config(const uint8_t *peer_addr, esp_now_rate_config_t *config) {
    (void)peer_addr;
    (void)config;
    return inited ? ESP_OK : ESP_ERR_ESPNOW_NOT_INIT;
}

// Received frames to the receive callback (the chip layer's recv_cb fills its ring buffer), as the Wi-Fi task does.
void wasm_espnow_task(void) {
    if (!inited || !recv_cb) {
        return;
    }
    uint8_t src[6], dest[6], data[ESP_NOW_MAX_DATA_LEN];
    int32_t n;
    while ((n = hw_espnow_recv(src, dest, data, sizeof(data))) >= 0) {
        wifi_pkt_rx_ctrl_t ctrl;
        memset(&ctrl, 0, sizeof(ctrl));
        ctrl.rssi = -40;
        esp_now_recv_info_t info = { .src_addr = src, .des_addr = dest, .rx_ctrl = &ctrl };
        recv_cb(&info, data, (int)n);
    }
}
