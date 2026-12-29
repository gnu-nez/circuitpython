// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/mdns_sim.c — the web workflow's mDNS server on the boards with the Wi-Fi stand-ins, on the simulated LAN's
// registry (js/net/bridge.mjs: the services every simulated board in the session advertises) that the mdns stand-in
// programs import (modules/network_sim/mdns.py) shares.  Only what CircuitPython's own web workflow calls: the server
// it starts (its hostname by the board's port's rule: ports/espressif and ports/raspberrypi common-hal/mdns/Server.c),
// the "_circuitpython._tcp" service it advertises, and the other boards' it lists in /cp/devices.json.

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "py/runtime.h"
#include "shared-bindings/mdns/Server.h"
#include "shared-bindings/mdns/RemoteService.h"
#include "shared-bindings/wifi/__init__.h"
#include "port/hw_imports.h"
#include "supervisor/shared/web_workflow/web_workflow.h"

extern char wasm_radio_hostname[64];

// The type objects (the server programs make is the stand-in's, in Python: these are never handed to a program).
MP_DEFINE_CONST_OBJ_TYPE(mdns_server_type, MP_QSTR_Server, MP_TYPE_FLAG_NONE);
MP_DEFINE_CONST_OBJ_TYPE(mdns_remoteservice_type, MP_QSTR_RemoteService, MP_TYPE_FLAG_NONE);

// The ESP's: the network interface's hostname.  The RP2's: one set (CIRCUITPY_WIFI_HOSTNAME, or a program's), else
// "cpy-" and the MAC's last three bytes.
void mdns_server_construct(mdns_server_obj_t *self, bool workflow) {
    (void)workflow;     // (its "circuitpython.local": the registry keeps services, not names)
    self->instance_name[0] = '\0';
    if (strstr(MICROPY_HW_MCU_NAME, "ESP32") != NULL || wasm_radio_hostname[0] != '\0') {
        strlcpy(self->hostname, wifi_get_hostname_raw(), sizeof(self->hostname));
    } else {
        uint8_t mac[6];
        wifi_radio_get_mac_address(&common_hal_wifi_radio_obj, mac);
        snprintf(self->hostname, sizeof(self->hostname), "cpy-%02x%02x%02x", mac[3], mac[4], mac[5]);
    }
    self->inited = true;
}

bool common_hal_mdns_server_deinited(mdns_server_obj_t *self) {
    return !self->inited;
}

// The server a program's mdns.Server(wifi.radio) is given while the web workflow has one (shared-bindings/mdns/Server.c:
// supervisor_web_workflow_mdns()), for the mdns stand-in (port/simnet.c: mdns_workflow): None without it, else its
// hostname, instance name and whether it's deinited.
mp_obj_t wasm_mdns_workflow(void) {
    mdns_server_obj_t *server = supervisor_web_workflow_mdns(MP_OBJ_FROM_PTR(&common_hal_wifi_radio_obj));
    if (server == NULL) {
        return mp_const_none;
    }
    mp_obj_t t[3] = { mp_obj_new_str_from_cstr(server->hostname),
                      mp_obj_new_str_from_cstr(common_hal_mdns_server_get_instance_name(server)),
                      mp_obj_new_bool(!server->inited) };
    return mp_obj_new_tuple(3, t);
}

// A program's change to that server: its hostname or instance name set, or deinit() (its services leave the LAN; the
// web workflow starts it again when it next starts, as on a board).
void wasm_mdns_workflow_set(const char *field, const char *value) {
    mdns_server_obj_t *server = supervisor_web_workflow_mdns(MP_OBJ_FROM_PTR(&common_hal_wifi_radio_obj));
    if (server == NULL) {
        return;
    }
    if (strcmp(field, "hostname") == 0) {
        strlcpy(server->hostname, value, sizeof(server->hostname));
    } else if (strcmp(field, "instance_name") == 0) {
        common_hal_mdns_server_set_instance_name(server, value);
    } else if (strcmp(field, "deinit") == 0 && server->inited) {
        server->inited = false;
        static const char req[] = "{\"op\":\"withdraw\"}";
        char reply[8];
        hw_net_mdns(req, sizeof(req) - 1, reply, sizeof(reply));
    }
}

const char *common_hal_mdns_server_get_hostname(mdns_server_obj_t *self) {
    return self->hostname;
}

const char *common_hal_mdns_server_get_instance_name(mdns_server_obj_t *self) {
    return self->instance_name[0] != '\0' ? self->instance_name : self->hostname;
}

void common_hal_mdns_server_set_instance_name(mdns_server_obj_t *self, const char *instance_name) {
    strlcpy(self->instance_name, instance_name, sizeof(self->instance_name));
}

// A JSON string's contents, as the registry's requests carry them (names with nothing to escape but quotes and
// backslashes).
static size_t json_str(char *out, size_t cap, const char *s) {
    size_t n = 0;
    for (; *s && n + 2 < cap; s++) {
        if (*s == '"' || *s == '\\') {
            out[n++] = '\\';
        }
        out[n++] = *s;
    }
    out[n] = '\0';
    return n;
}

void common_hal_mdns_server_advertise_service(mdns_server_obj_t *self, const char *service_type, const char *protocol,
    mp_int_t port, const char *txt_records[], size_t num_txt_records) {
    (void)txt_records;
    (void)num_txt_records;              // (the web workflow's have none)
    char host[80], instance[80], type[48], proto[16], req[400];
    json_str(host, sizeof(host), self->hostname);
    json_str(instance, sizeof(instance), common_hal_mdns_server_get_instance_name(self));
    json_str(type, sizeof(type), service_type);
    json_str(proto, sizeof(proto), protocol);
    uint32_t ip = wifi_radio_get_ipv4_address(&common_hal_wifi_radio_obj);
    uint8_t *o = (uint8_t *)&ip;
    int n = ip != 0
        ? snprintf(req, sizeof(req), "{\"op\":\"advertise\",\"hostname\":\"%s\",\"instance\":\"%s\",\"type\":\"%s\",\"proto\":\"%s\","
            "\"port\":%d,\"txt\":[],\"ip\":\"%d.%d.%d.%d\"}", host, instance, type, proto, (int)port, o[0], o[1], o[2], o[3])
        : snprintf(req, sizeof(req), "{\"op\":\"advertise\",\"hostname\":\"%s\",\"instance\":\"%s\",\"type\":\"%s\",\"proto\":\"%s\","
            "\"port\":%d,\"txt\":[],\"ip\":null}", host, instance, type, proto, (int)port);
    char reply[16];
    hw_net_mdns(req, (size_t)MIN(n, (int)sizeof(req) - 1), reply, sizeof(reply));
}

// The other boards' services of a type, at once (the registry answers what's advertised now): as lines of
// hostname, instance, port and address, tab-separated (the registry's "tsv" answer).
size_t mdns_server_find(mdns_server_obj_t *self, const char *service_type, const char *protocol,
    mp_float_t timeout, mdns_remoteservice_obj_t *out, size_t out_len) {
    (void)self;
    (void)timeout;
    char type[48], proto[16], req[160];
    json_str(type, sizeof(type), service_type);
    json_str(proto, sizeof(proto), protocol);
    int n = snprintf(req, sizeof(req), "{\"op\":\"find\",\"type\":\"%s\",\"proto\":\"%s\",\"format\":\"tsv\"}", type, proto);
    static char reply[2048];
    int32_t got = hw_net_mdns(req, (size_t)MIN(n, (int)sizeof(req) - 1), reply, sizeof(reply) - 1);
    if (got <= 0) {
        return 0;
    }
    reply[MIN(got, (int32_t)sizeof(reply) - 1)] = '\0';
    size_t count = 0;
    for (char *line = reply; *line && count < out_len;) {
        char *end = strchr(line, '\n');
        if (end != NULL) {
            *end = '\0';
        }
        char *field[4] = { line, NULL, NULL, NULL };
        for (int f = 1; f < 4 && field[f - 1] != NULL; f++) {
            char *tab = strchr(field[f - 1], '\t');
            if (tab != NULL) {
                *tab = '\0';
                field[f] = tab + 1;
            }
        }
        if (field[3] != NULL) {
            mdns_remoteservice_obj_t *r = &out[count++];
            r->base.type = &mdns_remoteservice_type;
            strlcpy(r->hostname, field[0], sizeof(r->hostname));
            strlcpy(r->instance_name, field[1], sizeof(r->instance_name));
            strlcpy(r->service_type, service_type, sizeof(r->service_type));
            strlcpy(r->protocol, protocol, sizeof(r->protocol));
            r->port = (uint16_t)atoi(field[2]);
            unsigned a = 0, b = 0, c = 0, d = 0;
            r->ipv4_address = sscanf(field[3], "%u.%u.%u.%u", &a, &b, &c, &d) == 4
                ? (a | (b << 8) | (c << 16) | (d << 24)) : 0;
        }
        if (end == NULL) {
            break;
        }
        line = end + 1;
    }
    return count;
}

const char *common_hal_mdns_remoteservice_get_hostname(mdns_remoteservice_obj_t *self) {
    return self->hostname;
}

const char *common_hal_mdns_remoteservice_get_instance_name(mdns_remoteservice_obj_t *self) {
    return self->instance_name;
}

mp_int_t common_hal_mdns_remoteservice_get_port(mdns_remoteservice_obj_t *self) {
    return self->port;
}

uint32_t mdns_remoteservice_get_ipv4_address(mdns_remoteservice_obj_t *self) {
    return self->ipv4_address;
}
