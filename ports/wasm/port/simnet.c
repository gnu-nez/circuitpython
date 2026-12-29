// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/simnet.c — _simnet, the simulated board's path to the network
// bridge (js/net/bridge.mjs).  Every call returns at once:
// lookups and connections are started here and polled, with time.sleep()
// between polls so the bridge can work.  modules/network_sim (wifi,
// socketpool, ssl) builds CircuitPython's blocking API on top.
//
//   enabled() -> bool                       the user turned the network on
//   resolve(host) -> id                     start a DNS lookup
//   result(id) -> None | [addr, ...] | -errno
//   open(udp, host, port, tls, server_hostname) -> id
//   state(id) -> 0 pending, 1 open, 2 closed, -errno
//   send(id, data[, host, port]) -> bytes sent | -errno
//   recv_into(id, buf, n) -> bytes | 0 at end of stream | -errno (-EAGAIN: none yet)
//   close(id)

#include <string.h>

#include "py/runtime.h"
#include "py/mperrno.h"
#include "py/objstr.h"
#include "port/hw_imports.h"

// The Wi-Fi radio's state, one truth for the wifi stand-in (modules/network_sim/wifi.py) and the C code that asks it
// (port/wifi_sim.c: the web workflow, the ESP espnow chip layer, os.uname()): whether it's enabled, its MAC, the network
// it joined and its hostname.
bool wasm_radio_enabled = true;
uint8_t wasm_radio_mac[6];
bool wasm_radio_mac_set = false;     // (port/wifi_sim.c's wasm_radio_identity sets it, once)
char wasm_radio_ssid[33];            // the network joined; "" while not connected
uint8_t wasm_radio_channel;
bool wasm_radio_secured;
char wasm_radio_hostname[64];        // "" until set: the port's default

#if CIRCUITPY_WIFI
#include "shared-bindings/wifi/__init__.h"
void wasm_radio_identity(void);
#endif

static mp_obj_t simnet_radio_enabled(size_t n_args, const mp_obj_t *args) {
    if (n_args) {
        #if CIRCUITPY_WIFI
        common_hal_wifi_radio_set_enabled(&common_hal_wifi_radio_obj, mp_obj_is_true(args[0]));
        #else
        wasm_radio_enabled = mp_obj_is_true(args[0]);
        #endif
    }
    return mp_obj_new_bool(wasm_radio_enabled);
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(simnet_radio_enabled_obj, 0, 1, simnet_radio_enabled);

#if CIRCUITPY_WIFI
// The stand-in's way to the radio's C side (port/wifi_sim.c): init (as the wifi module's import does on a board: a
// program's start of the radio), the hostname, the network joined, and which port's rules apply (the ESP's).
static mp_obj_t simnet_radio_init(void) {
    common_hal_wifi_init(true);
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_0(simnet_radio_init_obj, simnet_radio_init);

static mp_obj_t simnet_radio_hostname(size_t n_args, const mp_obj_t *args) {
    if (n_args) {
        strlcpy(wasm_radio_hostname, mp_obj_str_get_str(args[0]), sizeof(wasm_radio_hostname));
    }
    return mp_obj_new_str_from_cstr(wifi_get_hostname_raw());
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(simnet_radio_hostname_obj, 0, 1, simnet_radio_hostname);

static mp_obj_t simnet_radio_hostname_set(void) {
    return mp_obj_new_bool(wasm_radio_hostname[0] != '\0');
}
static MP_DEFINE_CONST_FUN_OBJ_0(simnet_radio_hostname_set_obj, simnet_radio_hostname_set);

// radio_network() -> None | (ssid, channel, secured); radio_network(ssid, channel, secured) joins; radio_network(None)
// leaves.
static mp_obj_t simnet_radio_network(size_t n_args, const mp_obj_t *args) {
    if (n_args == 1) {
        wasm_radio_ssid[0] = '\0';
    } else if (n_args == 3) {
        strlcpy(wasm_radio_ssid, mp_obj_str_get_str(args[0]), sizeof(wasm_radio_ssid));
        wasm_radio_channel = mp_obj_get_int(args[1]);
        wasm_radio_secured = mp_obj_is_true(args[2]);
    }
    if (wasm_radio_ssid[0] == '\0') {
        return mp_const_none;
    }
    mp_obj_t t[3] = { mp_obj_new_str_from_cstr(wasm_radio_ssid), MP_OBJ_NEW_SMALL_INT(wasm_radio_channel),
                      mp_obj_new_bool(wasm_radio_secured) };
    return mp_obj_new_tuple(3, t);
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(simnet_radio_network_obj, 0, 3, simnet_radio_network);

// The web workflow's mDNS server, for the mdns stand-in (port/mdns_sim.c): mdns_workflow() its state or None;
// mdns_workflow(field, value) a change ("hostname", "instance_name", "deinit").
#if CIRCUITPY_MDNS
extern mp_obj_t wasm_mdns_workflow(void);
extern void wasm_mdns_workflow_set(const char *field, const char *value);
#endif
static mp_obj_t simnet_mdns_workflow(size_t n_args, const mp_obj_t *args) {
    #if CIRCUITPY_MDNS
    if (n_args == 2) {
        wasm_mdns_workflow_set(mp_obj_str_get_str(args[0]), mp_obj_str_get_str(args[1]));
        return mp_const_none;
    }
    return wasm_mdns_workflow();
    #else
    (void)n_args;
    (void)args;
    return mp_const_none;
    #endif
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(simnet_mdns_workflow_obj, 0, 2, simnet_mdns_workflow);

static mp_obj_t simnet_radio_esp(void) {
    return mp_obj_new_bool(strstr(MICROPY_HW_MCU_NAME, "ESP32") != NULL);
}
static MP_DEFINE_CONST_FUN_OBJ_0(simnet_radio_esp_obj, simnet_radio_esp);
#endif

static mp_obj_t simnet_radio_mac(size_t n_args, const mp_obj_t *args) {
    if (n_args) {
        mp_buffer_info_t b;
        mp_get_buffer_raise(args[0], &b, MP_BUFFER_READ);
        memcpy(wasm_radio_mac, b.buf, b.len < 6 ? b.len : 6);
        wasm_radio_mac_set = true;
    }
    #if CIRCUITPY_WIFI
    wasm_radio_identity();
    #endif
    return mp_obj_new_bytes(wasm_radio_mac, 6);
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(simnet_radio_mac_obj, 0, 1, simnet_radio_mac);

// The board's own radio MAC, when the run gives one (as each real board has its own), else None.
static mp_obj_t simnet_host_mac(void) {
    uint8_t mac[6];
    return hw_net_host_mac(mac) ? mp_obj_new_bytes(mac, 6) : mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_0(simnet_host_mac_obj, simnet_host_mac);

static mp_obj_t simnet_enabled(void) {
    return mp_obj_new_bool(hw_net_enabled() != 0);
}
static MP_DEFINE_CONST_FUN_OBJ_0(simnet_enabled_obj, simnet_enabled);

static mp_obj_t simnet_resolve(mp_obj_t host_in) {
    size_t len;
    const char *host = mp_obj_str_get_data(host_in, &len);
    return mp_obj_new_int(hw_net_resolve(host, len));
}
static MP_DEFINE_CONST_FUN_OBJ_1(simnet_resolve_obj, simnet_resolve);

// mdns (modules/network_sim/mdns.py): a JSON request to the simulated LAN's mDNS registry, its JSON reply (None: no
// network attached).
static mp_obj_t simnet_mdns(mp_obj_t req_in) {
    size_t len;
    const char *req = mp_obj_str_get_data(req_in, &len);
    char out[2048];
    int32_t n = hw_net_mdns(req, len, out, sizeof(out));
    if (n < 0) {
        return mp_const_none;
    }
    return mp_obj_new_str(out, n < (int32_t)sizeof(out) ? (size_t)n : sizeof(out));
}
static MP_DEFINE_CONST_FUN_OBJ_1(simnet_mdns_obj, simnet_mdns);

static mp_obj_t simnet_result(mp_obj_t id_in) {
    char buf[256];
    int32_t n = hw_net_result(mp_obj_get_int(id_in), buf, sizeof(buf));
    // Not yet: the bridge answers with CircuitPython's own EAGAIN (js/net/bridge.mjs's E table), as
    // every other hw.net_* call does.  (This compared with -6, WASI's EAGAIN, so every lookup still
    // pending at the first poll came back as error -11: "Name or service not known" at once.  The
    // network tests connected to 127.0.0.1, an address, which needs no lookup.)
    if (n == -MP_EAGAIN) {
        return mp_const_none;
    }
    if (n < 0) {
        return mp_obj_new_int(n);
    }
    mp_obj_t list = mp_obj_new_list(0, NULL);
    size_t start = 0;
    for (size_t i = 0; i <= (size_t)n; i++) {
        if (i == (size_t)n || buf[i] == ',') {
            if (i > start) {
                mp_obj_list_append(list, mp_obj_new_str(buf + start, i - start));
            }
            start = i + 1;
        }
    }
    return list;
}
static MP_DEFINE_CONST_FUN_OBJ_1(simnet_result_obj, simnet_result);

static mp_obj_t simnet_open(size_t n_args, const mp_obj_t *args) {
    size_t host_len, sni_len = 0;
    const char *host = mp_obj_str_get_data(args[1], &host_len);
    const char *sni = NULL;
    if (args[4] != mp_const_none) {
        sni = mp_obj_str_get_data(args[4], &sni_len);
    }
    return mp_obj_new_int(hw_net_open(mp_obj_is_true(args[0]), host, host_len,
        mp_obj_get_int(args[2]), mp_obj_is_true(args[3]), sni, sni_len));
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(simnet_open_obj, 5, 5, simnet_open);

static mp_obj_t simnet_state(mp_obj_t id_in) {
    return mp_obj_new_int(hw_net_state(mp_obj_get_int(id_in)));
}
static MP_DEFINE_CONST_FUN_OBJ_1(simnet_state_obj, simnet_state);

static mp_obj_t simnet_send(size_t n_args, const mp_obj_t *args) {
    mp_buffer_info_t data;
    mp_get_buffer_raise(args[1], &data, MP_BUFFER_READ);
    size_t to_len = 0;
    const char *to = NULL;
    uint32_t to_port = 0;
    if (n_args >= 4 && args[2] != mp_const_none) {
        to = mp_obj_str_get_data(args[2], &to_len);
        to_port = mp_obj_get_int(args[3]);
    }
    return mp_obj_new_int(hw_net_send(mp_obj_get_int(args[0]), data.buf, data.len, to, to_len, to_port));
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(simnet_send_obj, 2, 4, simnet_send);

static mp_obj_t simnet_recv_into(mp_obj_t id_in, mp_obj_t buf_in, mp_obj_t n_in) {
    mp_buffer_info_t buf;
    mp_get_buffer_raise(buf_in, &buf, MP_BUFFER_WRITE);
    mp_int_t n = mp_obj_get_int(n_in);
    if (n <= 0 || (size_t)n > buf.len) {
        n = buf.len;
    }
    return mp_obj_new_int(hw_net_recv(mp_obj_get_int(id_in), buf.buf, n));
}
static MP_DEFINE_CONST_FUN_OBJ_3(simnet_recv_into_obj, simnet_recv_into);

static mp_obj_t simnet_close(mp_obj_t id_in) {
    hw_net_close(mp_obj_get_int(id_in));
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(simnet_close_obj, simnet_close);

// listen(port[, own_ap]) -> a listening id | -errno; accept(id) -> a connection's id | None (none waiting) | -errno.
// own_ap: on the board's own access point, which its stations reach with the network off (bit 16 for the host).
static mp_obj_t simnet_listen(size_t n_args, const mp_obj_t *args) {
    int32_t port = mp_obj_get_int(args[0]) & 0xFFFF;
    bool own_ap = n_args > 1 && mp_obj_is_true(args[1]);
    return mp_obj_new_int(hw_net_listen(port | (own_ap ? 0x10000 : 0)));
}
static MP_DEFINE_CONST_FUN_OBJ_VAR_BETWEEN(simnet_listen_obj, 1, 2, simnet_listen);

static mp_obj_t simnet_accept(mp_obj_t id_in) {
    int32_t n = hw_net_accept(mp_obj_get_int(id_in));
    return n == -MP_EAGAIN ? mp_const_none : mp_obj_new_int(n);
}
static MP_DEFINE_CONST_FUN_OBJ_1(simnet_accept_obj, simnet_accept);

static const mp_rom_map_elem_t simnet_globals_table[] = {
    { MP_ROM_QSTR(MP_QSTR___name__), MP_ROM_QSTR(MP_QSTR__simnet) },
    { MP_ROM_QSTR(MP_QSTR_enabled), MP_ROM_PTR(&simnet_enabled_obj) },
    { MP_ROM_QSTR(MP_QSTR_radio_enabled), MP_ROM_PTR(&simnet_radio_enabled_obj) },
    { MP_ROM_QSTR(MP_QSTR_radio_mac), MP_ROM_PTR(&simnet_radio_mac_obj) },
    #if CIRCUITPY_WIFI
    { MP_ROM_QSTR(MP_QSTR_radio_init), MP_ROM_PTR(&simnet_radio_init_obj) },
    { MP_ROM_QSTR(MP_QSTR_radio_hostname), MP_ROM_PTR(&simnet_radio_hostname_obj) },
    { MP_ROM_QSTR(MP_QSTR_radio_hostname_set), MP_ROM_PTR(&simnet_radio_hostname_set_obj) },
    { MP_ROM_QSTR(MP_QSTR_radio_network), MP_ROM_PTR(&simnet_radio_network_obj) },
    { MP_ROM_QSTR(MP_QSTR_radio_esp), MP_ROM_PTR(&simnet_radio_esp_obj) },
    { MP_ROM_QSTR(MP_QSTR_mdns_workflow), MP_ROM_PTR(&simnet_mdns_workflow_obj) },
    #endif
    { MP_ROM_QSTR(MP_QSTR_host_mac), MP_ROM_PTR(&simnet_host_mac_obj) },
    { MP_ROM_QSTR(MP_QSTR_resolve), MP_ROM_PTR(&simnet_resolve_obj) },
    { MP_ROM_QSTR(MP_QSTR_mdns), MP_ROM_PTR(&simnet_mdns_obj) },
    { MP_ROM_QSTR(MP_QSTR_result), MP_ROM_PTR(&simnet_result_obj) },
    { MP_ROM_QSTR(MP_QSTR_open), MP_ROM_PTR(&simnet_open_obj) },
    { MP_ROM_QSTR(MP_QSTR_state), MP_ROM_PTR(&simnet_state_obj) },
    { MP_ROM_QSTR(MP_QSTR_send), MP_ROM_PTR(&simnet_send_obj) },
    { MP_ROM_QSTR(MP_QSTR_recv_into), MP_ROM_PTR(&simnet_recv_into_obj) },
    { MP_ROM_QSTR(MP_QSTR_listen), MP_ROM_PTR(&simnet_listen_obj) },
    { MP_ROM_QSTR(MP_QSTR_accept), MP_ROM_PTR(&simnet_accept_obj) },
    { MP_ROM_QSTR(MP_QSTR_close), MP_ROM_PTR(&simnet_close_obj) },
};
static MP_DEFINE_CONST_DICT(simnet_globals, simnet_globals_table);

const mp_obj_module_t simnet_module = {
    .base = { &mp_type_module },
    .globals = (mp_obj_dict_t *)&simnet_globals,
};
MP_REGISTER_MODULE(MP_QSTR__simnet, simnet_module);
