// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/wifi_sim.c — the Wi-Fi radio as C code sees it on the boards with the Wi-Fi stand-ins (the MagTag's ESP32-S2,
// the Pico 2 W's and the Unicorns' CYW43): the web workflow (supervisor/shared/web_workflow), ESP-NOW (the ESP port's
// chip layer) and os.uname()'s nodename (shared-module/os).  One radio: its state is port/simnet.c's, which the wifi
// stand-in programs import (modules/network_sim/wifi.py) reads and writes through _simnet.  The rules follow each
// board's port (ports/espressif and ports/raspberrypi, common-hal/wifi/__init__.c and Radio.c): init, who started the
// radio (a program, or the supervisor's web workflow, whose connection outlives a program), the reset at a program's
// end, the default hostname.  A connection joins the simulated access point at once when the network is on, as the
// stand-in's connect() does; with it off no network is in range.

#include <stdio.h>
#include <string.h>

#include "py/runtime.h"
#include "shared-bindings/microcontroller/Processor.h"
#include "shared-bindings/wifi/__init__.h"
#include "shared-bindings/wifi/Radio.h"
#include "supervisor/shared/network.h"
#if CIRCUITPY_SETTINGS_TOML
#include "supervisor/shared/settings.h"
#endif
#include "port/hw_imports.h"

// The state (port/simnet.c's, shared with the stand-in).
extern bool wasm_radio_enabled;
extern uint8_t wasm_radio_mac[6];
extern bool wasm_radio_mac_set;
extern char wasm_radio_ssid[33];            // the network joined; "" while not connected
extern uint8_t wasm_radio_channel;
extern bool wasm_radio_secured;
extern char wasm_radio_hostname[64];        // "" until set: the default (wifi_get_default_hostname)

wifi_radio_obj_t common_hal_wifi_radio_obj;

static bool wifi_inited;
static bool wifi_user_initiated;

// The ESP port's rules on the MagTag, the RP2's (CYW43) on the others.
static bool radio_is_esp(void) {
    return strstr(MICROPY_HW_MCU_NAME, "ESP32") != NULL;
}

// The radio's MAC, set once: the ESP32-S2's station MAC is the chip's base MAC, which is also microcontroller.cpu.uid
// (ESP-IDF's esp_efuse_mac_get_default); a CYW43's is the run's own when it gives one, else a made-up Raspberry Pi one.
void wasm_radio_identity(void) {
    if (wasm_radio_mac_set) {
        return;
    }
    if (radio_is_esp()) {
        uint8_t uid[COMMON_HAL_MCU_PROCESSOR_UID_LENGTH];
        common_hal_mcu_processor_get_uid(uid);
        memcpy(wasm_radio_mac, uid, MIN(sizeof(uid), (size_t)6));
    } else if (!hw_net_host_mac(wasm_radio_mac)) {
        static const uint8_t made_up[6] = { 0x28, 0xcd, 0xc1, 0x00, 0x5e, 0x01 };
        memcpy(wasm_radio_mac, made_up, 6);
    }
    wasm_radio_mac_set = true;
}

// The hostname the station interface starts with: the ESP port's "cpy-<board>-<MAC>" (supervisor/shared/network.c),
// the CYW43 driver's CYW43_HOST_NAME, which the Pico SDK sets to "PicoW" (its cyw43_configport.h).
void wifi_get_default_hostname(char *buf, size_t buf_size) {
    if (radio_is_esp()) {
        if (buf_size < 18) {
            if (buf_size > 0) {
                buf[0] = '\0';
            }
            return;
        }
        wasm_radio_identity();
        network_format_default_hostname(buf, MIN(buf_size, (size_t)32), wasm_radio_mac);
    } else {
        strlcpy(buf, "PicoW", buf_size);
    }
}

// The station interface's hostname: one set (CIRCUITPY_WIFI_HOSTNAME, or a program's), else the default.
const char *wifi_get_hostname_raw(void) {
    static char default_hostname[64];
    if (wasm_radio_hostname[0] != '\0') {
        return wasm_radio_hostname;
    }
    wifi_get_default_hostname(default_hostname, sizeof(default_hostname));
    return default_hostname;
}

void common_hal_wifi_init(bool user_initiated) {
    if (wifi_inited) {
        if (user_initiated && !wifi_user_initiated) {
            common_hal_wifi_radio_set_enabled(&common_hal_wifi_radio_obj, true);
        }
        return;
    }
    wifi_inited = true;
    wifi_user_initiated = user_initiated;
    common_hal_wifi_radio_obj.base.type = &mp_type_object;      // (a name for the radio: its state is _simnet's)
    wasm_radio_identity();
    #if CIRCUITPY_SETTINGS_TOML
    char hostname[sizeof(wasm_radio_hostname)];
    if (settings_get_str("CIRCUITPY_WIFI_HOSTNAME", hostname, sizeof(hostname)) == SETTINGS_OK) {
        strlcpy(wasm_radio_hostname, hostname, sizeof(wasm_radio_hostname));
    }
    #endif
    common_hal_wifi_radio_set_enabled(&common_hal_wifi_radio_obj, true);
}

bool wifi_is_initialized(void) {
    return wifi_inited;
}

// At a program's end (the port's reset, as reset_port's): a radio the program started is turned off, as both ports'
// wifi_reset does, and its connection with it.  One the web workflow started stays up.
void wifi_user_reset(void) {
    if (wifi_user_initiated) {
        common_hal_wifi_radio_set_enabled(&common_hal_wifi_radio_obj, false);
        wifi_user_initiated = false;
    }
}

void common_hal_wifi_gc_collect(void) {
}

// (Off until something starts it: a program's import of wifi, the web workflow, ESP-NOW.)
bool common_hal_wifi_radio_get_enabled(wifi_radio_obj_t *self) {
    (void)self;
    return wifi_inited && wasm_radio_enabled;
}

void common_hal_wifi_radio_set_enabled(wifi_radio_obj_t *self, bool enabled) {
    (void)self;
    wasm_radio_enabled = enabled;
    if (!enabled) {
        wasm_radio_ssid[0] = '\0';          // (off, the radio leaves its network)
        #if CIRCUITPY_MDNS
        if (radio_is_esp()) {
            // The ESP's mdns_server_deinit_singleton(): the web workflow's server, if it's the one up (a program's own
            // is the stand-in's: modules/network_sim/wifi.py).
            extern void wasm_mdns_workflow_set(const char *field, const char *value);
            wasm_mdns_workflow_set("deinit", "");
        }
        #endif
    }
}

void wifi_radio_get_mac_address(wifi_radio_obj_t *self, uint8_t *mac) {
    (void)self;
    wasm_radio_identity();
    memcpy(mac, wasm_radio_mac, 6);
}

// Joins the simulated access point at once when the network is on (any password; its channel 6 unless one is given),
// as the stand-in's connect() does.  Off: no network with that SSID is in range.
wifi_radio_error_t common_hal_wifi_radio_connect(wifi_radio_obj_t *self, uint8_t *ssid, size_t ssid_len,
    uint8_t *password, size_t password_len, uint8_t channel, mp_float_t timeout, uint8_t *bssid, size_t bssid_len) {
    (void)self;
    (void)password;
    (void)timeout;
    (void)bssid;
    (void)bssid_len;
    if (!wasm_radio_enabled || !hw_net_enabled()) {
        return WIFI_RADIO_ERROR_NO_AP_FOUND;
    }
    memcpy(wasm_radio_ssid, ssid, MIN(ssid_len, sizeof(wasm_radio_ssid) - 1));
    wasm_radio_ssid[MIN(ssid_len, sizeof(wasm_radio_ssid) - 1)] = '\0';
    wasm_radio_channel = channel ? channel : 6;
    wasm_radio_secured = password_len > 0;
    return WIFI_RADIO_ERROR_NONE;
}

bool common_hal_wifi_radio_get_connected(wifi_radio_obj_t *self) {
    (void)self;
    return wasm_radio_ssid[0] != '\0';
}

// The station's address, 192.168.4.2 on the simulated network (the stand-in's), in memory order a.b.c.d as lwIP keeps
// it; 0 while not connected.
uint32_t wifi_radio_get_ipv4_address(wifi_radio_obj_t *self) {
    if (!common_hal_wifi_radio_get_connected(self)) {
        return 0;
    }
    return 192u | (168u << 8) | (4u << 16) | (2u << 24);
}
