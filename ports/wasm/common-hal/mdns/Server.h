// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// The web workflow's mDNS server (port/mdns_sim.c), on the simulated LAN's registry (js/net/bridge.mjs) that the mdns
// stand-in programs import (modules/network_sim/mdns.py) shares.

#pragma once

#include <stdbool.h>
#include "py/obj.h"

typedef struct {
    mp_obj_base_t base;
    char hostname[64];
    char instance_name[64];
    bool inited;
} mdns_server_obj_t;
