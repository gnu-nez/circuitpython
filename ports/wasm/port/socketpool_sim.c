// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// port/socketpool_sim.c — the web workflow's sockets on the boards with the Wi-Fi stand-ins: TCP over the network
// bridge (js/net/bridge.mjs, the hw.net_* imports _simnet uses too), a listening socket's connections being the host's
// visitors (a browser on the board's network: the page, MCP, a test, a forwarded port).  Only what CircuitPython's own
// web workflow (supervisor/shared/web_workflow: web_workflow.c, websocket.c, display_stream.c) calls, the way its
// sockets work on a board's port (ports/raspberrypi and ports/espressif common-hal/socketpool/Socket.c): it gives
// each a timeout of 0 and polls from the background, so no call here waits.  The socketpool programs import is the
// stand-in (modules/network_sim/socketpool.py), on the same bridge.  The bridge brings data between frames, and
// nothing calls back when it does: the port's tick asks for the workflow's background pass while a socket is open
// (wasm_socketpool_sim_tick), as a board's network stack does when data comes in.

#include <string.h>

#include "py/mperrno.h"
#include "py/runtime.h"
#include "shared-bindings/socketpool/Socket.h"
#include "shared-bindings/socketpool/SocketPool.h"
#include "supervisor/workflow.h"
#include "port/hw_imports.h"

// The type objects the workflow's sockets carry (their methods are the stand-in's, in Python: these are never handed
// to a program).
MP_DEFINE_CONST_OBJ_TYPE(socketpool_socketpool_type, MP_QSTR_SocketPool, MP_TYPE_FLAG_NONE);
MP_DEFINE_CONST_OBJ_TYPE(socketpool_socket_type, MP_QSTR_Socket, MP_TYPE_FLAG_NONE);

#define BRIDGE_PENDING 0
#define BRIDGE_OPEN 1

static int open_sockets;            // listening or connected: the tick asks for background passes while any is

void common_hal_socketpool_socketpool_construct(socketpool_socketpool_obj_t *self, mp_obj_t network_interface) {
    self->base.type = &socketpool_socketpool_type;
    self->radio = network_interface;
}

static void forget(socketpool_socket_obj_t *self) {
    if (self->id >= 0) {
        hw_net_close(self->id);
        open_sockets--;
    }
    self->id = -1;
    self->listening = false;
}

bool socketpool_socket(socketpool_socketpool_obj_t *self, socketpool_socketpool_addressfamily_t family,
    socketpool_socketpool_sock_t type, int proto, socketpool_socket_obj_t *sock) {
    (void)self;
    (void)family;
    (void)proto;
    if (type != SOCKETPOOL_SOCK_STREAM) {
        return false;                   // (the workflow's are TCP)
    }
    sock->base.type = &socketpool_socket_type;
    sock->id = -1;
    sock->timeout_ms = (uint32_t)-1;
    sock->port = 0;
    sock->type = type;
    sock->listening = false;
    return true;
}

size_t common_hal_socketpool_socket_bind(socketpool_socket_obj_t *self, const char *host, size_t hostlen, uint32_t port) {
    (void)host;
    (void)hostlen;
    self->port = port;
    return 0;
}

// Listening needs the radio on a network with the network on (the bridge refuses otherwise), as the stand-in's.
bool common_hal_socketpool_socket_listen(socketpool_socket_obj_t *self, int backlog) {
    (void)backlog;
    int32_t id = hw_net_listen(self->port | HW_NET_LISTEN_SUPERVISOR);
    if (id < 0) {
        return false;
    }
    self->id = id;
    self->listening = true;
    open_sockets++;
    return true;
}

// A visitor waiting, onto accepted: its handle (> 0), else -EAGAIN (none yet, the socket's timeout 0) or -EBADF.
int socketpool_socket_accept(socketpool_socket_obj_t *self, mp_obj_t *peer_out, socketpool_socket_obj_t *accepted) {
    if (self->id < 0 || !self->listening) {
        return -MP_EBADF;
    }
    int32_t id = hw_net_accept(self->id);
    if (id < 0) {
        return id == -MP_EAGAIN ? -MP_EAGAIN : -MP_EBADF;
    }
    if (peer_out != NULL) {
        mp_obj_t t[2] = { mp_obj_new_str_from_cstr("192.168.4.10"), MP_OBJ_NEW_SMALL_INT(49152 + id % 16384) };
        *peer_out = mp_obj_new_tuple(2, t);
    }
    if (accepted->id >= 0) {
        forget(accepted);
    }
    accepted->base.type = &socketpool_socket_type;
    accepted->id = id;
    accepted->timeout_ms = self->timeout_ms;
    accepted->type = SOCKETPOOL_SOCK_STREAM;
    accepted->listening = false;
    accepted->port = self->port;
    open_sockets++;
    return id;
}

// What came in, up to len: its length, 0 once the visitor has closed and all of it is read, -EAGAIN while nothing is
// waiting (the timeout 0), -ENOTCONN on no connection.
int socketpool_socket_recv_into(socketpool_socket_obj_t *self, const uint8_t *buf, uint32_t len) {
    if (self->id < 0 || self->listening) {
        return -MP_ENOTCONN;
    }
    int32_t n = hw_net_recv(self->id, (uint8_t *)buf, len);
    return n;
}

mp_uint_t common_hal_socketpool_socket_recv_into(socketpool_socket_obj_t *self, const uint8_t *buf, uint32_t len) {
    int n = socketpool_socket_recv_into(self, buf, len);
    if (n < 0) {
        mp_raise_OSError(-n);
    }
    return n;
}

// The bridge takes all of it at once (the visitor's buffer, or its stream to a forwarded port).
int socketpool_socket_send(socketpool_socket_obj_t *self, const uint8_t *buf, uint32_t len) {
    if (self->id < 0 || self->listening) {
        return -MP_ENOTCONN;
    }
    return hw_net_send(self->id, buf, len, NULL, 0, 0);
}

mp_uint_t common_hal_socketpool_socket_send(socketpool_socket_obj_t *self, const uint8_t *buf, uint32_t len) {
    int n = socketpool_socket_send(self, buf, len);
    if (n < 0) {
        mp_raise_OSError(-n);
    }
    return n;
}

void socketpool_socket_close(socketpool_socket_obj_t *self) {
    forget(self);
}

void common_hal_socketpool_socket_close(socketpool_socket_obj_t *self) {
    socketpool_socket_close(self);
}

bool common_hal_socketpool_socket_get_closed(socketpool_socket_obj_t *self) {
    return self->id < 0;
}

// Connected while the visitor's connection is open (its close ends it, as a peer's FIN does lwIP's).
bool common_hal_socketpool_socket_get_connected(socketpool_socket_obj_t *self) {
    return self->id >= 0 && !self->listening && hw_net_state(self->id) == BRIDGE_OPEN;
}

void common_hal_socketpool_socket_settimeout(socketpool_socket_obj_t *self, uint32_t timeout_ms) {
    self->timeout_ms = timeout_ms;
}

// TCP_NODELAY and the like: nothing to tune on the bridge, which sends each write as it comes.
int common_hal_socketpool_socket_setsockopt(socketpool_socket_obj_t *self, int level, int optname, const void *value, size_t optlen) {
    (void)self;
    (void)level;
    (void)optname;
    (void)value;
    (void)optlen;
    return 0;
}

// The workflow's static sockets start closed (once: as the ports' socketpool_socket_reset, a socket already set up is
// left as it is).
void socketpool_socket_reset(socketpool_socket_obj_t *self) {
    if (self->base.type == &socketpool_socket_type) {
        return;
    }
    self->base.type = &socketpool_socket_type;
    self->id = -1;
    self->listening = false;
}

// A connection handed to another socket object (the display page's websocket takes the workflow's).
void socketpool_socket_move(socketpool_socket_obj_t *self, socketpool_socket_obj_t *sock) {
    *sock = *self;
    self->id = -1;
    self->listening = false;
}

void socketpool_socket_poll_resume(void) {
}

// From the port's tick: while a socket is open, the workflow's background pass runs every tick (a frame's when the
// board is idle), to accept visitors and read what they sent.
void wasm_socketpool_sim_tick(void) {
    if (open_sockets > 0) {
        supervisor_workflow_request_background();
    }
}

bool wasm_socketpool_sim_open(void) {
    return open_sockets > 0;
}
