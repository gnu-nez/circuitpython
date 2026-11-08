// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Copyright (c) 2026 CircuitPython WASM port contributors
//
// SPDX-License-Identifier: MIT
//
// port/debugger.c — breakpoints and stepping for the debug build (DEBUGGER=1;
// DECISIONS.md D6, research/debugger.md).
//
// Not sys.settrace: its tracer is Python called from C, which can't pause
// (port/vm_abort.c), so it would block the host.  Instead the VM's
// per-instruction hook (MICROPY_VM_HOOK_INSTR, mpconfigport.h) calls
// wasm_dbg_check while the debugger is active.  A stop is only made on the
// main chain (code.py's frames); one wanted inside code run from C waits for
// the next instruction back on it.  Stopping goes through the usual pause
// (HOOK_LOOP's abort), and while stopped port_frame doesn't run the VM, so
// the host keeps going and asks here for the state.
//
// Exports (JS):
//   dbg_set_breakpoints(text, len)   "file:line\n" ...  (file as compiled: "/code.py", "/lib/x.py")
//   dbg_resume(mode)                 0 continue, 1 step over, 2 step in, 3 step out
//   dbg_pause()                      stop at the next instruction on the main chain
//   dbg_stopped()                    1 while stopped
//   dbg_state() -> len               JSON in dbg_buf: the reason and the stack (file, line,
//                                    function, arguments) and the module's globals
//   dbg_eval(text, len) -> len       an expression in the stopped frame's globals and
//                                    arguments; its repr (or the error) in dbg_buf
//   dbg_buf_addr()

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "py/bc.h"
#include "py/compile.h"
#include "py/lexer.h"
#include "py/nlr.h"
#include "py/objfun.h"
#include "py/objstr.h"
#include "py/runtime.h"
#include "py/stackctrl.h"

#if WASM_DEBUGGER

extern bool wasm_vm_on_main_chain(mp_code_state_t *cs);
extern void wasm_vm_request_suspend(void);

#define MAX_BREAKPOINTS 64
#define BUF_SIZE 16384

bool wasm_dbg_active;            // breakpoints set, a step or a pause in progress
bool wasm_dbg_stopped;

enum { RUN_CONTINUE, RUN_STEP_OVER, RUN_STEP_IN, RUN_STEP_OUT };
static struct { qstr file; size_t line; } bps[MAX_BREAKPOINTS];
static size_t n_bps;
static int mode = RUN_CONTINUE;
static size_t step_depth;
static bool pause_requested;
static bool want_stop;           // a stop is due, at the next instruction on the main chain
static const char *stop_reason = "";
static mp_code_state_t *stopped_cs;
static mp_code_state_t *last_cs;  // the line the VM was last on, to see a new one start
static size_t last_line;
static mp_code_state_t *skip_cs;  // where it stopped: run that instruction before stopping again
static const byte *skip_ip;
static bool in_eval;
static char dbg_buf[BUF_SIZE];
static size_t buf_len;

static void update_active(void) {
    wasm_dbg_active = n_bps > 0 || mode != RUN_CONTINUE || pause_requested || want_stop;
}

static size_t depth_of(mp_code_state_t *cs) {
    size_t d = 0;
    #if MICROPY_STACKLESS
    for (; cs != NULL; cs = cs->prev) {
        d++;
    }
    #endif
    return d;
}

// The frame's source file, function name and current line (as vm.c's
// traceback code works them out).
static void frame_info(mp_code_state_t *cs, qstr *file, qstr *name, size_t *line) {
    const byte *ip = cs->fun_bc->bytecode;
    MP_BC_PRELUDE_SIG_DECODE(ip);
    MP_BC_PRELUDE_SIZE_DECODE(ip);
    const byte *line_info_top = ip + n_info;
    const byte *bytecode_start = ip + n_info + n_cell;
    size_t bc = cs->ip - bytecode_start;
    qstr block_name = mp_decode_uint_value(ip);
    for (size_t i = 0; i < 1 + n_pos_args + n_kwonly_args; ++i) {
        ip = mp_decode_uint_skip(ip);
    }
    #if MICROPY_EMIT_BYTECODE_USES_QSTR_TABLE
    *name = cs->fun_bc->context->constants.qstr_table[block_name];
    *file = cs->fun_bc->context->constants.qstr_table[0];
    #else
    *name = block_name;
    *file = cs->fun_bc->context->constants.source_file;
    #endif
    *line = mp_bytecode_get_source_line(ip, line_info_top, bc);
    (void)n_state; (void)n_exc_stack; (void)scope_flags; (void)n_def_pos_args;
}

static qstr frame_file(mp_code_state_t *cs) {
    #if MICROPY_EMIT_BYTECODE_USES_QSTR_TABLE
    return cs->fun_bc->context->constants.qstr_table[0];
    #else
    return cs->fun_bc->context->constants.source_file;
    #endif
}

static bool file_has_breakpoints(qstr file) {
    for (size_t i = 0; i < n_bps; i++) {
        if (bps[i].file == file) {
            return true;
        }
    }
    return false;
}

bool wasm_dbg_check(void *p) {
    mp_code_state_t *cs = p;
    if (in_eval || wasm_dbg_stopped) {
        return false;
    }
    if (cs == skip_cs && cs->ip == skip_ip) {
        return false;               // the instruction it stopped at: run it
    }
    skip_cs = NULL;
    bool main = wasm_vm_on_main_chain(cs);
    if (!want_stop) {
        if (pause_requested) {
            want_stop = true;
            stop_reason = "pause";
        } else if (mode == RUN_STEP_OUT && main && depth_of(cs) < step_depth) {
            want_stop = true;
            stop_reason = "step";
        } else {
            qstr file, name;
            size_t line;
            if (mode == RUN_CONTINUE && !file_has_breakpoints(frame_file(cs))) {
                return false;
            }
            frame_info(cs, &file, &name, &line);
            bool new_line = cs != last_cs || line != last_line;
            last_cs = cs;
            last_line = line;
            if (!new_line) {
                return false;
            }
            for (size_t i = 0; i < n_bps; i++) {
                if (bps[i].file == file && bps[i].line == line) {
                    want_stop = true;
                    stop_reason = "breakpoint";
                }
            }
            if (!want_stop && main && (mode == RUN_STEP_IN || (mode == RUN_STEP_OVER && depth_of(cs) <= step_depth))) {
                want_stop = true;
                stop_reason = "step";
            }
        }
    }
    if (!want_stop || !main) {
        update_active();
        return false;               // off the main chain: stop when back on it
    }
    // Stop here: the pause in HOOK_LOOP aborts the VM; it resumes at this instruction.
    want_stop = false;
    pause_requested = false;
    mode = RUN_CONTINUE;
    stopped_cs = cs;
    skip_cs = cs;
    skip_ip = cs->ip;
    wasm_dbg_stopped = true;
    update_active();
    wasm_vm_request_suspend();
    return true;
}

// ── JSON into dbg_buf ──

static void out(const char *s, size_t n) {
    if (buf_len + n >= BUF_SIZE) {
        n = BUF_SIZE - 1 - buf_len;
    }
    memcpy(dbg_buf + buf_len, s, n);
    buf_len += n;
    dbg_buf[buf_len] = 0;
}

static void out_str(const char *s) {
    out(s, strlen(s));
}

static void out_json_string(const char *s, size_t n) {
    out("\"", 1);
    for (size_t i = 0; i < n; i++) {
        char c = s[i];
        char esc[8];
        if (c == '"' || c == '\\') {
            esc[0] = '\\'; esc[1] = c;
            out(esc, 2);
        } else if ((unsigned char)c < 0x20) {
            snprintf(esc, sizeof(esc), "\\u%04x", c);
            out(esc, 6);
        } else {
            out(&c, 1);
        }
    }
    out("\"", 1);
}

// repr(obj), cut at 200 characters, or "<error>" if repr raises.
static void out_repr(mp_obj_t obj) {
    vstr_t vstr;
    vstr_init(&vstr, 64);
    mp_print_t print;
    vstr_init_print(&vstr, 64, &print);
    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        mp_obj_print_helper(&print, obj, PRINT_REPR);
        nlr_pop();
    } else {
        vstr_reset(&vstr);
        vstr_add_str(&vstr, "<error>");
    }
    size_t n = vstr.len > 200 ? 200 : vstr.len;
    out_json_string(vstr.buf, n);
    vstr_clear(&vstr);
}

static void out_frame(mp_code_state_t *cs) {
    qstr file, name;
    size_t line;
    frame_info(cs, &file, &name, &line);
    char num[24];
    out_str("{\"file\":");
    out_json_string(qstr_str(file), strlen(qstr_str(file)));
    out_str(",\"function\":");
    out_json_string(qstr_str(name), strlen(qstr_str(name)));
    snprintf(num, sizeof(num), ",\"line\":%u", (unsigned)line);
    out_str(num);
    // The arguments: names from the prelude, values from the frame's state.
    out_str(",\"args\":{");
    const byte *ip = cs->fun_bc->bytecode;
    MP_BC_PRELUDE_SIG_DECODE(ip);
    MP_BC_PRELUDE_SIZE_DECODE(ip);
    ip = mp_decode_uint_skip(ip);       // the function's name
    size_t n_args = n_pos_args + n_kwonly_args;
    for (size_t i = 0; i < n_args; i++) {
        qstr arg = mp_decode_uint_value(ip);
        ip = mp_decode_uint_skip(ip);
        #if MICROPY_EMIT_BYTECODE_USES_QSTR_TABLE
        arg = cs->fun_bc->context->constants.qstr_table[arg];
        #endif
        mp_obj_t v = cs->state[n_state - 1 - i];
        if (i) {
            out(",", 1);
        }
        out_json_string(qstr_str(arg), strlen(qstr_str(arg)));
        out(":", 1);
        if (v == MP_OBJ_NULL) {
            out_str("\"<unbound>\"");
        } else {
            out_repr(v);
        }
    }
    out_str("}}");
    (void)n_info; (void)n_cell; (void)n_exc_stack; (void)scope_flags; (void)n_def_pos_args;
}

static mp_obj_dict_t *frame_globals(mp_code_state_t *cs) {
    return cs->fun_bc->context->module.globals;
}

// The exports run straight from JS, above where the C stack check was
// anchored (port_step.c's core_init, deeper in a frame), so re-anchor it
// here for the duration, then put it back.
typedef struct { char *top; size_t limit; } stack_anchor_t;

static stack_anchor_t anchor_here(void) {
    stack_anchor_t saved = { MP_STATE_THREAD(stack_top), MP_STATE_THREAD(stack_limit) };
    mp_cstack_init_with_sp_here(64 * 1024);
    return saved;
}

static void anchor_restore(stack_anchor_t saved) {
    MP_STATE_THREAD(stack_top) = saved.top;
    MP_STATE_THREAD(stack_limit) = saved.limit;
}

// ── exports ──

__attribute__((export_name("dbg_buf_addr")))
uintptr_t dbg_buf_addr(void) {
    return (uintptr_t)dbg_buf;
}

__attribute__((export_name("dbg_set_breakpoints")))
void dbg_set_breakpoints(const char *text, uint32_t len) {
    n_bps = 0;
    const char *p = text, *end = text + len;
    while (p < end && n_bps < MAX_BREAKPOINTS) {
        const char *nl = memchr(p, '\n', end - p);
        const char *line_end = nl ? nl : end;
        const char *colon = NULL;
        for (const char *q = line_end; q > p; q--) {
            if (q[-1] == ':') {
                colon = q - 1;
                break;
            }
        }
        if (colon) {
            bps[n_bps].file = qstr_from_strn(p, colon - p);
            bps[n_bps].line = strtoul(colon + 1, NULL, 10);
            n_bps++;
        }
        p = line_end + 1;
    }
    last_cs = NULL;
    update_active();
}

__attribute__((export_name("dbg_resume")))
void dbg_resume(uint32_t how) {
    mode = how <= RUN_STEP_OUT ? (int)how : RUN_CONTINUE;
    step_depth = stopped_cs ? depth_of(stopped_cs) : 0;
    if (stopped_cs) {
        qstr file, name;
        frame_info(stopped_cs, &file, &name, &last_line);
        last_cs = stopped_cs;           // a step stops at the next new line
    }
    wasm_dbg_stopped = false;
    stopped_cs = NULL;
    update_active();
}

__attribute__((export_name("dbg_pause")))
void dbg_pause(void) {
    pause_requested = true;
    update_active();
}

__attribute__((export_name("dbg_stopped")))
uint32_t dbg_stopped(void) {
    return wasm_dbg_stopped;
}

__attribute__((export_name("dbg_state")))
uint32_t dbg_state(void) {
    buf_len = 0;
    dbg_buf[0] = 0;
    if (!wasm_dbg_stopped || stopped_cs == NULL) {
        out_str("{\"stopped\":false}");
        return buf_len;
    }
    stack_anchor_t anchor = anchor_here();
    out_str("{\"stopped\":true,\"reason\":");
    out_json_string(stop_reason, strlen(stop_reason));
    out_str(",\"frames\":[");
    size_t i = 0;
    for (mp_code_state_t *cs = stopped_cs; cs != NULL && i < 32; i++) {
        if (i) {
            out(",", 1);
        }
        out_frame(cs);
        #if MICROPY_STACKLESS
        cs = cs->prev;
        #else
        cs = NULL;
        #endif
    }
    out_str("],\"globals\":{");
    mp_map_t *map = &frame_globals(stopped_cs)->map;
    size_t shown = 0;
    for (size_t j = 0; j < map->alloc && shown < 100; j++) {
        if (!mp_map_slot_is_filled(map, j)) {
            continue;
        }
        size_t klen;
        const char *k = mp_obj_str_get_data(map->table[j].key, &klen);
        if (klen >= 2 && k[0] == '_' && k[1] == '_') {
            continue;                   // __name__, __file__, ...
        }
        if (shown++) {
            out(",", 1);
        }
        out_json_string(k, klen);
        out(":", 1);
        out_repr(map->table[j].value);
    }
    out_str("}}");
    anchor_restore(anchor);
    return buf_len;
}

__attribute__((export_name("dbg_eval")))
uint32_t dbg_eval(const char *text, uint32_t len) {
    buf_len = 0;
    dbg_buf[0] = 0;
    if (!wasm_dbg_stopped || stopped_cs == NULL) {
        out_str("{\"error\":\"not stopped\"}");
        return buf_len;
    }
    // The stopped frame's arguments as locals, its module's globals.
    mp_obj_dict_t *locals = MP_OBJ_TO_PTR(mp_obj_new_dict(0));
    const byte *ip = stopped_cs->fun_bc->bytecode;
    MP_BC_PRELUDE_SIG_DECODE(ip);
    MP_BC_PRELUDE_SIZE_DECODE(ip);
    ip = mp_decode_uint_skip(ip);
    for (size_t i = 0; i < n_pos_args + n_kwonly_args; i++) {
        qstr arg = mp_decode_uint_value(ip);
        ip = mp_decode_uint_skip(ip);
        #if MICROPY_EMIT_BYTECODE_USES_QSTR_TABLE
        arg = stopped_cs->fun_bc->context->constants.qstr_table[arg];
        #endif
        mp_obj_t v = stopped_cs->state[n_state - 1 - i];
        if (v != MP_OBJ_NULL) {
            mp_obj_dict_store(MP_OBJ_FROM_PTR(locals), MP_OBJ_NEW_QSTR(arg), v);
        }
    }
    (void)n_info; (void)n_cell; (void)n_exc_stack; (void)scope_flags; (void)n_def_pos_args;
    stack_anchor_t anchor = anchor_here();
    in_eval = true;
    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        mp_lexer_t *lex = mp_lexer_new_from_str_len(MP_QSTR__lt_stdin_gt_, text, len, 0);
        mp_obj_t result = mp_parse_compile_execute(lex, MP_PARSE_EVAL_INPUT, frame_globals(stopped_cs), locals);
        nlr_pop();
        out_str("{\"result\":");
        out_repr(result);
        out_str("}");
    } else {
        out_str("{\"error\":");
        out_repr(MP_OBJ_FROM_PTR(nlr.ret_val));
        out_str("}");
    }
    in_eval = false;
    anchor_restore(anchor);
    return buf_len;
}

#endif // WASM_DEBUGGER
