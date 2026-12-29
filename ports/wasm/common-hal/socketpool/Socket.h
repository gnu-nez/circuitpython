// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// A socket in C: CircuitPython's own over an AirLift (_airlift), or the web workflow's own on a board with the Wi-Fi
// stand-ins (port/socketpool_sim.c, on the network bridge; the socketpool programs import is the stand-in,
// modules/network_sim/socketpool.py).

#pragma once

#if CIRCUITPY_AIRLIFT
#include "shared-module/_airlift/socketpool.h"
#else
#include "py/obj.h"

typedef struct {
    mp_obj_base_t base;
    int32_t id;                 // the bridge's connection or listening handle; -1: none (closed)
    uint32_t timeout_ms;        // (kept: the web workflow's sockets don't block, so every call returns at once)
    uint16_t port;              // bind()'s, for listen()
    uint8_t type;
    bool listening;
} socketpool_socket_obj_t;

// The sockets' poll is the port's tick (port/socketpool_sim.c): nothing to wake.
void socketpool_socket_poll_resume(void);
#endif
