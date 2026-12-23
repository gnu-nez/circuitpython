// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/mpthreadport.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// mpthreadport.c — atomic sections, on one thread.
//
// CircuitPython's shared code brackets what an interrupt mustn't cut into
// (the background callback queue, the tick count) with atomic sections: on a
// board they disable interrupts, on the Unix port they take a lock.  Here
// nothing can cut in: there is one thread and no interrupts, and a frame is
// paused only at the VM's own checks (port/vm_abort.c), never inside C.  So
// the two functions do nothing; they are kept for the code that calls them.
// (They used to count their nesting for a reader that was never written.)

#include "mpthreadport.h"

void mp_thread_begin_atomic_section(void) {
}

void mp_thread_end_atomic_section(void) {
}
