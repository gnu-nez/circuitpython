// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/mpthreadport.h by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// mpthreadport.h — atomic sections, on one thread (mpthreadport.c).
//
// The build has no threads (MICROPY_PY_THREAD is 0), so there is no thread
// API here: only the atomic sections CircuitPython's shared code asks for.

#pragma once

// Do nothing: one thread, no interrupts (see mpthreadport.c).
void mp_thread_begin_atomic_section(void);
void mp_thread_end_atomic_section(void);
