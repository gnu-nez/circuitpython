// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT

#pragma once

#include "py/obj.h"

// A service another simulated board advertises (port/mdns_sim.c's find).
typedef struct {
    mp_obj_base_t base;
    char hostname[64];
    char instance_name[64];
    char service_type[32];
    char protocol[8];
    uint16_t port;
    uint32_t ipv4_address;      // (in memory order a.b.c.d, as the boards' lwIP keeps it)
} mdns_remoteservice_obj_t;
