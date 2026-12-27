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
//     which writes to the display and the console.

#include "port/serial.h"
#include "py/builtin.h"
#include <stdlib.h>
#include <string.h>

#include "py/mpconfig.h"
#include "py/mphal.h"
#include "py/mpstate.h"
#include "py/runtime.h"
#include "py/stream.h"

#include "supervisor/shared/serial.h"
#include "port/budget.h"
#include "py/nlr.h"

extern int32_t wasm_suspend(uint32_t ms);       // port/vm_abort.c: 1 if the whole stack was suspended (JSPI)

/* ------------------------------------------------------------------ */
/* stdin — hook-aware blocking read                                    */
/*                                                                     */
/* Pattern from supervisor/shared/micropython.c:26-37.                 */
/* The hook checks the frame's budget.  At the REPL's prompt nothing   */
/* waits here: port/port_step.c feeds the REPL one character at a      */
/* time.  A running program's input() pauses at the call (below).      */
/* ------------------------------------------------------------------ */

/* Runtime mode flag — lives in port_mem. */
#include "port/port_memory.h"

#if MICROPY_ENABLE_VM_ABORT
// input() while Python runs (code.py, boot.py, a REPL statement): the call
// pauses until a whole line has been typed (a CR or LF in the serial input),
// then returns it, with the echo a board's readline would show.  Backspace
// edits it.  (Only input() called straight from Python on the main chain;
// anything else that reads stdin there still can't wait.)
//
// The line so far is taken out of the serial input as it arrives, as a board's
// readline takes each character: a line longer than the serial input holds
// (4087 bytes, a long paste) fills it with no Enter in it, and waiting for the
// Enter there waited for good (review finding R48).  Kept in C memory, not the
// heap: it outlives the frames the call is paused across.
static char *input_partial;
static size_t input_partial_len, input_partial_cap;

static void input_partial_add(uint8_t c) {
    if (c == 8 || c == 127) {
        if (input_partial_len > 0) {
            input_partial_len--;
        }
        return;
    }
    if (c < 32 && c != '\t') {
        return;
    }
    if (input_partial_len == input_partial_cap) {
        size_t cap = input_partial_cap ? input_partial_cap * 2 : 256;
        char *grown = realloc(input_partial, cap);
        if (grown == NULL) {
            return;                          // the C heap is full: the byte is lost
        }
        input_partial = grown;
        input_partial_cap = cap;
    }
    input_partial[input_partial_len++] = (char)c;
}

static mp_obj_t input_line_poll(void) {
    uint8_t c;
    for (;;) {
        if (serial_rx_peek(0) < 0) {
            return MP_OBJ_NULL;              // no whole line yet (what came is kept)
        }
        serial_rx_read(&c, 1);
        if (c == '\r' || c == '\n') {
            break;
        }
        input_partial_add(c);
    }
    if (c == '\r' && serial_rx_peek(0) == '\n') {
        serial_rx_read(&c, 1);               // and the LF of a CR LF
    }
    vstr_t line;
    vstr_init(&line, input_partial_len + 1);
    vstr_add_strn(&line, input_partial, input_partial_len);
    input_partial_len = 0;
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

#if MICROPY_ENABLE_VM_ABORT
extern bool wasm_vm_code_running(void);
extern bool wasm_vm_called_from_python(mp_obj_t callee);
extern bool wasm_vm_pause_call(mp_obj_t callee, mp_obj_t (*poll)(void));

// sys.stdin.read(n) and sys.stdin.readline() (and their sys.stdin.buffer
// forms) called straight from Python: with too little typed, the call pauses
// until the whole of what it reads is waiting, then runs (stdin_read_poll),
// as input() does.  So it waits on every host, JSPI or not.  What the read
// takes is counted in the serial input first, so a read that goes ahead never
// runs short partway (stdin_committed: the bytes it found, still to come).
static size_t stdin_committed;
static mp_obj_t stdin_read_args[3];      // the method, sys.stdin, the argument
static size_t stdin_read_nargs;
static bool stdin_polling;

// The bytes the read needs from the serial input, if they're all there; 0 if not.
static size_t stdin_bytes_for(mp_obj_t *args, size_t n_args) {
    size_t avail = serial_rx_available();
    if (args[0] == MP_OBJ_FROM_PTR(&mp_stream_unbuffered_readline_obj)) {
        mp_int_t max = n_args > 0 && args[2] != mp_const_none ? mp_obj_get_int(args[2]) : -1;
        for (size_t i = 0; i < avail; i++) {
            int c = serial_rx_peek(i);
            if (c == '\r' || c == '\n' || (max >= 0 && (mp_int_t)(i + 1) >= max)) {
                return i + 1;
            }
        }
        return 0;
    }
    mp_int_t want = mp_obj_get_int(args[2]);
    if (!mp_get_stream(args[1])->is_text) {
        return (mp_int_t)avail >= want ? (size_t)want : 0;
    }
    // A text read counts characters (py/stream.c reads exactly their bytes).
    size_t i = 0;
    for (mp_int_t chars = 0; chars < want; chars++) {
        if (i >= avail) {
            return 0;
        }
        int b = serial_rx_peek(i);
        size_t len = (b & 0x80) == 0 ? 1 : (b & 0xe0) == 0xc0 ? 2 : (b & 0xf0) == 0xe0 ? 3 : (b & 0xf8) == 0xf0 ? 4 : 5;
        i += len;
    }
    return i <= avail ? i : 0;
}

static mp_obj_t stdin_read_poll(void) {
    if (stdin_bytes_for(stdin_read_args, stdin_read_nargs) == 0
        && serial_bytes_available() <= serial_rx_available()) {
        return MP_OBJ_NULL;
    }
    mp_obj_t result = MP_OBJ_NULL;
    nlr_buf_t nlr;
    stdin_polling = true;
    if (nlr_push(&nlr) == 0) {
        result = mp_call_method_n_kw(stdin_read_nargs, 0, stdin_read_args);
        nlr_pop();
    } else {
        MP_STATE_THREAD(mp_pending_exception) = MP_OBJ_FROM_PTR(nlr.ret_val);   // raised at the call
    }
    stdin_polling = false;
    stdin_read_args[0] = stdin_read_args[1] = stdin_read_args[2] = MP_OBJ_NULL;
    return result;
}

// At the first byte a read asks for: go ahead (what it takes is there) or
// pause its call.  Doesn't return when it pauses.
static void stdin_read_start(void) {
    mp_obj_t *sp = wasm_call_site.sp;
    if (sp == NULL) {
        return;
    }
    mp_obj_t callee = sp[0];
    size_t n_args = wasm_call_site.unum & 0xff, n_kw = (wasm_call_site.unum >> 8) & 0xff;
    bool readline = callee == MP_OBJ_FROM_PTR(&mp_stream_unbuffered_readline_obj);
    if (!(readline ? n_args <= 1 : (callee == MP_OBJ_FROM_PTR(&mp_stream_read_obj) && n_args == 1)) || n_kw != 0
        || !wasm_vm_called_from_python(callee)) {
        return;                              // another read, or not straight from Python
    }
    mp_obj_t args[3] = { callee, sp[1], n_args ? sp[2] : MP_OBJ_NULL };
    size_t need = stdin_bytes_for(args, n_args);
    if (need > 0) {
        stdin_committed = need - 1;
        return;
    }
    if (serial_bytes_available() > serial_rx_available()) {
        return;                              // typed through another way in (a USB host keyboard): taken as it comes
    }
    stdin_read_args[0] = args[0];
    stdin_read_args[1] = args[1];
    stdin_read_args[2] = args[2];
    stdin_read_nargs = n_args;
    if (!wasm_vm_pause_call(callee, stdin_read_poll)) {
        stdin_read_args[0] = stdin_read_args[1] = stdin_read_args[2] = MP_OBJ_NULL;
    }
}
#endif

int mp_hal_stdin_rx_chr(void) {
    #if MICROPY_ENABLE_VM_ABORT
    if (stdin_polling && serial_bytes_available()) {
        return serial_read();                // the paused read, run now that what it reads is here
    }
    // input() while Python runs, with no whole line typed yet: pause the call
    // (it doesn't return here) until there is one.
    if (wasm_vm_code_running() && !line_typed()
        && wasm_vm_called_from_python(MP_OBJ_FROM_PTR(&mp_builtin_input_obj))) {
        input_partial_len = 0;               // a new line (an input() ended by Ctrl-C left part of one)
        wasm_vm_pause_call(MP_OBJ_FROM_PTR(&mp_builtin_input_obj), input_line_poll);
    }
    if (stdin_committed > 0) {
        stdin_committed--;                   // the rest of a read that found its bytes waiting
    } else if (wasm_vm_code_running() && !stdin_polling) {
        stdin_read_start();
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
        // A running program waits here for serial input (sys.stdin.read(),
        // a library's own readline), as on a board.  Input only arrives from
        // the host, so where the host can suspend the whole stack (JSPI) it
        // does, a frame at a time, while what's typed comes in and Ctrl-C can
        // interrupt (mp_handle_pending above).  A host without JSPI can't let
        // input in during this C call; a read called straight from Python
        // pauses at its call instead (wait_at_read, above), and anything else
        // says so.
        extern bool wasm_vm_code_running(void);
        if (wasm_vm_code_running()) {
            if (wasm_suspend(16)) {
                budget_frame_start();
                RUN_BACKGROUND_TASKS;
                continue;
            }
            mp_raise_NotImplementedError(MP_ERROR_TEXT("waiting for serial input here takes JSPI in the simulator (input() and sys.stdin.read() called from your code don't)"));
        }
        #endif
        // No input available: the hook above aborts when the budget is
        // spent, returning control to JS.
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
