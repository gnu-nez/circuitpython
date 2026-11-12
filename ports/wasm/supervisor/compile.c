// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Based on ports/wasm/supervisor/compile.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// supervisor/compile.c — Unified compilation service.
//
// All paths that turn source text into a runnable code_state go through
// here: REPL expressions, code.py, JS-injected snippets, CLI mode.
//
// Returns a code_state allocated on pystack, ready for either:
//   - VM execution via abort-resume (browser mode)
//   - mp_call_function_0() (CLI mode — blocking execution)
//
// Design refs:
//   design/behavior/04-script-execution.md  (compile step)
//   design/behavior/05-vm-lifecycle.md      (code_state on pystack)

#include <stdio.h>

#include "py/compile.h"
#include "py/runtime.h"
#include "py/mphal.h"

#include "supervisor/compile.h"
#include "py/reader.h"
#include "port/hw_imports.h"

#include <string.h>

// The logic analyzer's directives (js/analyzer/directives.mjs): __logic__("line|command|argument"),
// defined in a program's globals when its source had directives.
static mp_obj_t wasm_logic(mp_obj_t text) {
    size_t len;
    const char *s = mp_obj_str_get_data(text, &len);
    hw_logic(s, len);
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_1(wasm_logic_obj, wasm_logic);

#if WASM_DEBUGGER
void wasm_dbg_install(void);                // port/debugger.c
#endif

// A program's lexer: its whole source, as JavaScript's directive filter leaves it (*filtered:
// whether it changed anything).  Line numbers stay as in the file.
static mp_lexer_t *lexer_for_file(const char *path, bool *filtered) {
    qstr name = qstr_from_str(path);
    mp_reader_t reader;
    mp_reader_new_file(&reader, name);
    vstr_t src;
    vstr_init(&src, 1024);
    for (;;) {
        mp_uint_t c = reader.readbyte(reader.data);
        if (c == MP_READER_EOF) {
            break;
        }
        vstr_add_byte(&src, (byte)c);
    }
    reader.close(reader.data);
    int32_t n = hw_source_filter(path, strlen(path), src.buf, src.len);
    *filtered = n >= 0;
    if (n < 0) {
        return mp_lexer_new_from_str_len(name, src.buf, src.len, src.alloc);
    }
    vstr_clear(&src);
    char *out = m_new(char, n + 1);
    hw_source_filter_copy(out);
    return mp_lexer_new_from_str_len(name, out, n, n + 1);
}

mp_code_state_t *cp_compile_str(const char *src, size_t len,
                                 mp_parse_input_kind_t mode) {
    mp_obj_t module_fun = MP_OBJ_NULL;

    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        mp_lexer_t *lex = mp_lexer_new_from_str_len(
            MP_QSTR__lt_stdin_gt_, src, len, 0);
        qstr source_name = lex->source_name;
        mp_parse_tree_t parse_tree = mp_parse(lex, mode);
        module_fun = mp_compile(&parse_tree, source_name,
            mode == MP_PARSE_SINGLE_INPUT);
        nlr_pop();
    } else {
        mp_obj_print_exception(&mp_plat_print, MP_OBJ_FROM_PTR(nlr.ret_val));
        return NULL;
    }

    mp_code_state_t *cs = mp_obj_fun_bc_prepare_codestate(
        module_fun, 0, 0, NULL);
    if (cs == NULL) {
        fprintf(stderr, "[compile] cannot create code state\n");
        return NULL;
    }
    cs->prev = NULL;
    return cs;
}

mp_code_state_t *cp_compile_file(const char *path) {
    mp_obj_t module_fun = MP_OBJ_NULL;

    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        bool directives = false;
        mp_lexer_t *lex = lexer_for_file(path, &directives);
        qstr source_name = lex->source_name;
        if (directives) {
            mp_store_global(MP_QSTR___logic__, MP_OBJ_FROM_PTR(&wasm_logic_obj));
        }
        #if WASM_DEBUGGER
        wasm_dbg_install();                 // the debugger's tracer (port/debugger.c): this program's frames
        #endif
        // __file__, as CircuitPython's pyexec sets it for code.py: the name
        // relative to the drive ("code.py"), which guides build paths from
        // (cwd = ("/" + __file__).rsplit("/", 1)[0]).
        const char *rel = path;
        while (*rel == '/') {
            rel++;
        }
        mp_store_global(MP_QSTR___file__, MP_OBJ_NEW_QSTR(qstr_from_str(rel)));
        mp_parse_tree_t parse_tree = mp_parse(lex, MP_PARSE_FILE_INPUT);
        module_fun = mp_compile(&parse_tree, source_name, false);
        nlr_pop();
    } else {
        mp_obj_print_exception(&mp_plat_print, MP_OBJ_FROM_PTR(nlr.ret_val));
        return NULL;
    }

    mp_code_state_t *cs = mp_obj_fun_bc_prepare_codestate(
        module_fun, 0, 0, NULL);
    if (cs == NULL) {
        fprintf(stderr, "[compile] cannot create code state for %s\n", path);
        return NULL;
    }
    cs->prev = NULL;
    return cs;
}
