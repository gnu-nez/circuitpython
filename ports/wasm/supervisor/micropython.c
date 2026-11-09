// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/supervisor/micropython.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT

// Port-local HAL I/O for WASM.
//
// Replaces supervisor/shared/micropython.c with WASM-specific routing.
// Same interface (mp_hal_stdin_rx_chr, mp_hal_stdout_tx_strn), but
// routes through our port-local serial.c instead of the shared one.
//
// Key design:
//   - mp_hal_stdin_rx_chr() loops with MICROPY_VM_HOOK_LOOP so that
//     background tasks run and the wall-clock budget is checked.
//     When budget expires with no input, the VM yields back to JS.
//   - mp_hal_stdout_tx_strn() routes through serial_write_substring()
//     which handles display + console + CLI paths.

#include "port/serial.h"
#include "py/builtin.h"
#include <string.h>

#include "py/mpconfig.h"
#include "py/mphal.h"
#include "py/mpstate.h"
#include "py/runtime.h"
#include "py/stream.h"

#include "supervisor/shared/serial.h"

/* ------------------------------------------------------------------ */
/* stdin — hook-aware blocking read                                    */
/*                                                                     */
/* Pattern from supervisor/shared/micropython.c:26-37.                 */
/* The MICROPY_VM_HOOK_LOOP fires background tasks + budget check.     */
/* In browser mode, if budget expires with no input, the VM yields     */
/* back to JS via MP_VM_RETURN_YIELD.  The REPL suspends mid-call;     */
/* next cp_step() resumes where it left off.                           */
/* ------------------------------------------------------------------ */

/* Runtime mode flag — lives in port_mem. */
#include "port/port_memory.h"

#if MICROPY_ENABLE_VM_ABORT
// input() while Python runs (code.py, boot.py, a REPL statement): the call
// pauses until a whole line has been typed (a CR or LF in the serial input),
// then returns it, with the echo a board's readline would show.  Backspace
// edits it.  (Only input() called straight from Python on the main chain;
// anything else that reads stdin there still can't wait.)
static mp_obj_t input_line_poll(void) {
    size_t n = serial_rx_available();
    size_t end = 0;
    while (end < n) {
        int c = serial_rx_peek(end);
        if (c == '\r' || c == '\n') {
            break;
        }
        end++;
    }
    if (end == n) {
        return MP_OBJ_NULL;                  // no whole line yet
    }
    vstr_t line;
    vstr_init(&line, end + 1);
    for (size_t i = 0; i < end; i++) {
        uint8_t c;
        serial_rx_read(&c, 1);
        if (c == 8 || c == 127) {
            if (line.len > 0) {
                line.len--;
            }
        } else if (c >= 32 || c == '\t') {
            vstr_add_byte(&line, c);
        }
    }
    uint8_t nl;
    serial_rx_read(&nl, 1);                  // the CR or LF
    if (nl == '\r' && serial_rx_peek(0) == '\n') {
        serial_rx_read(&nl, 1);              // and the LF of a CR LF
    }
    mp_hal_stdout_tx_strn(line.buf, line.len);
    mp_hal_stdout_tx_str("\r\n");
    return mp_obj_new_str_from_vstr(&line);
}

static bool line_typed(void) {
    size_t n = serial_rx_available();
    for (size_t i = 0; i < n; i++) {
        int c = serial_rx_peek(i);
        if (c == '\r' || c == '\n') {
            return true;
        }
    }
    return false;
}
#endif

int mp_hal_stdin_rx_chr(void) {
    #if MICROPY_ENABLE_VM_ABORT
    // input() while Python runs, with no whole line typed yet: pause the call
    // (it doesn't return here) until there is one.
    extern bool wasm_vm_code_running(void);
    extern bool wasm_vm_called_from_python(mp_obj_t callee);
    extern bool wasm_vm_pause_call(mp_obj_t callee, mp_obj_t (*poll)(void));
    if (!port_mem.cli_mode && wasm_vm_code_running() && !line_typed()
        && wasm_vm_called_from_python(MP_OBJ_FROM_PTR(&mp_builtin_input_obj))) {
        wasm_vm_pause_call(MP_OBJ_FROM_PTR(&mp_builtin_input_obj), input_line_poll);
    }
    #endif
    for (;;) {
        #if MICROPY_ENABLE_VM_ABORT
        // No Python frame here: in the REPL this keeps the old budget
        // behaviour; while code.py runs it never pauses (see vm_abort.c).
        wasm_vm_hook_loop(NULL);
        #endif
        mp_handle_pending(true);
        if (serial_bytes_available()) {
            return serial_read();
        }
        #if MICROPY_ENABLE_VM_ABORT
        // Waiting for input inside code.py would need the VM to pause in
        // the middle of this C call and retry it later, which the port
        // can't do yet.  In the browser that would block the worker for
        // good (input can only arrive between frames), so say so instead.
        extern bool wasm_vm_code_running(void);
        if (!port_mem.cli_mode && wasm_vm_code_running()) {
            mp_raise_NotImplementedError(MP_ERROR_TEXT("waiting for serial input here isn't supported in the simulator (input() is)"));
        }
        #endif
        // No input available.  In browser mode, the hook above will
        // abort when budget is spent, returning control to JS.
        // In CLI mode, serial_bytes_available() includes
        // board_serial_bytes_available() which returns 0 (can't poll
        // WASI stdin), so we fall through to serial_read() which
        // calls board_serial_read() → blocking read(STDIN_FILENO).
        if (port_mem.cli_mode) {
            return serial_read();
        }
    }
}

/* ------------------------------------------------------------------ */
/* stdout — route through serial multiplexer                           */
/* ------------------------------------------------------------------ */

// While the chip boots (port/port_step.c), what's printed also goes to
// boot_out.txt, as CircuitPython's supervisor/shared/micropython.c does:
// capped at one filesystem block (512 bytes), with a note when it's cut.
vstr_t *wasm_boot_output;

mp_uint_t mp_hal_stdout_tx_strn(const char *str, size_t len) {
    if (wasm_boot_output != NULL) {
        static const char truncated[] = "[truncated due to length]";
        size_t maxlen = 512 - sizeof(truncated);   // includes the '\0', so the '\n' fits
        if (len + wasm_boot_output->len > maxlen) {
            vstr_add_strn(wasm_boot_output, str, maxlen - wasm_boot_output->len);
            vstr_add_str(wasm_boot_output, truncated);
            vstr_add_byte(wasm_boot_output, '\n');
            wasm_boot_output = NULL;
        } else {
            vstr_add_strn(wasm_boot_output, str, len);
        }
    }
    return serial_write_substring(str, len);
}

void mp_hal_stdout_tx_str(const char *str) {
    mp_hal_stdout_tx_strn(str, strlen(str));
}

/* Cooked version: convert \n to \r\n.
 * In practice, the terminal handles this, but provide for completeness. */
void mp_hal_stdout_tx_strn_cooked(const char *str, size_t len) {
    while (len > 0) {
        /* Find next newline */
        const char *nl = memchr(str, '\n', len);
        if (nl == NULL) {
            mp_hal_stdout_tx_strn(str, len);
            break;
        }
        /* Write up to and including the character before \n */
        size_t prefix = nl - str;
        if (prefix > 0) {
            mp_hal_stdout_tx_strn(str, prefix);
        }
        /* Write \r\n */
        mp_hal_stdout_tx_strn("\r\n", 2);
        str = nl + 1;
        len -= prefix + 1;
    }
}

/* ------------------------------------------------------------------ */
/* stdio poll — check if input is available                            */
/* ------------------------------------------------------------------ */

uintptr_t mp_hal_stdio_poll(uintptr_t poll_flags) {
    uintptr_t ret = 0;
    if ((poll_flags & MP_STREAM_POLL_RD) && serial_bytes_available()) {
        ret |= MP_STREAM_POLL_RD;
    }
    return ret;
}
