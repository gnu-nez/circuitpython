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
// here: REPL statements, boot.py, code.py.
//
// Returns a code_state allocated on pystack, ready for the VM to run
// across frames (abort-resume).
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

// The same call for modules other than the program's own files, which can't see its globals:
// __import__("_logic").at("lib/sensor.py:23|start|") (the filter writes it so).
static const mp_rom_map_elem_t logic_module_globals_table[] = {
    { MP_ROM_QSTR(MP_QSTR___name__), MP_ROM_QSTR(MP_QSTR__logic) },
    { MP_ROM_QSTR(MP_QSTR_at), MP_ROM_PTR(&wasm_logic_obj) },
};
static MP_DEFINE_CONST_DICT(logic_module_globals, logic_module_globals_table);
const mp_obj_module_t wasm_logic_module = {
    .base = { &mp_type_module },
    .globals = (mp_obj_dict_t *)&logic_module_globals,
};
MP_REGISTER_MODULE(MP_QSTR__logic, wasm_logic_module);

#if WASM_DEBUGGER
void wasm_dbg_install(void);                // port/debugger.c
#endif

// A program's lexer, its source through the directive filter: port/file_reader.c.
mp_lexer_t *wasm_lexer_for_file(qstr name, bool *filtered);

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

mp_obj_t cp_compile_error;

// A program's name as main.c gives it: the board's own files by their lists' names, run from "/" ("code.py", which
// tracebacks, "code.py output:" and the status bar show), anything else (a next code file) as it was set.
const char *cp_program_name(const char *path) {
    static const char *const own[] = {
        "/code.txt", "/code.py", "/main.py", "/main.txt", "/boot.py", "/boot.txt", "/safemode.txt", "/safemode.py",
    };
    for (size_t i = 0; i < MP_ARRAY_SIZE(own); i++) {
        if (strcmp(path, own[i]) == 0) {
            return path + 1;
        }
    }
    return path;
}

mp_code_state_t *cp_compile_file(const char *path) {
    mp_obj_t module_fun = MP_OBJ_NULL;
    cp_compile_error = MP_OBJ_NULL;

    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        bool directives = false;
        mp_lexer_t *lex = wasm_lexer_for_file(qstr_from_str(path), &directives);
        lex->source_name = qstr_from_str(cp_program_name(path));    // (the file is read by its path)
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
        cp_compile_error = MP_OBJ_FROM_PTR(nlr.ret_val);
        mp_obj_print_exception(&mp_plat_print, cp_compile_error);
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
