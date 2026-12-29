// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-FileCopyrightText: Inspired by ports/wasm/supervisor/supervisor.c by CircuitPython contributors
// SPDX-FileCopyrightText: Adapted by CircuitPython WASM Port Devs
//
// SPDX-License-Identifier: MIT
//
// port/port_step.c — Port lifecycle state machine.
//
// The execution model (MICROPY_ENABLE_VM_ABORT, the design's "Option 3"):
//     abort-resume via nlr_jump_abort.  Budget enforcement is deferred
//     until the first HOOK_LOOP (backwards branch).  Setup/import code
//     runs to completion on the first frame.  Once the main loop starts,
//     ip/sp saved by HOOK_LOOP are always current.
//
// (The import's other model, "Option 1", a VM that yields by returning, needed a changed
// py/vm.c this tree never had; its file and its blocks here are gone.)
//
// Design refs:
//   ports/wasm/supervisor/supervisor.c     (_core_init, wasm_frame)
//   ports/wasm/design/abort-resume.md      (halt/resume comparison)
//   design/behavior/04-script-execution.md (boot, code, REPL sequence)
//   design/behavior/05-vm-lifecycle.md     (cleanup_after_vm, start_mp)
//   design/behavior/06-runtime-environments.md (frame budget, abort-resume)

#include "port/chip_reset.h"             // (every board: a chip reset)
#include "port/serial.h"                 // (every board: a program's end waits for its queued output)
#if CIRCUITPY_ATEXIT
#include "shared-module/atexit/__init__.h"
#endif
#include "shared-bindings/microcontroller/Processor.h"
#include "genhdr/mpversion.h"
#include <stdio.h>
#include "port/hw_imports.h"
#include "py/builtin.h"
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>

#include "port/port_step.h"
#include "port/port_memory.h"
#include "port/usb_device_sim.h"
mp_obj_t wasm_circuitpy_vfs(void);   // common-hal/storage
void wasm_drive_reset_owner(void);
bool wasm_drive_code_owns(void);
bool wasm_drive_shared(void);
#include "port/hal.h"
#include "port/constants.h"

#include "py/runtime.h"
#include "py/gc.h"
#include "py/bc.h"
#include "py/objfun.h"
#include "py/mphal.h"
#include "py/cstack.h"
#include "extmod/vfs.h"
#include "supervisor/compile.h"
#include "supervisor/background_callback.h"
#include "supervisor/shared/serial.h"
#include "shared/runtime/pyexec.h"
#include "common-hal/microcontroller/Pin.h"

#if CIRCUITPY_KEYPAD
#include "shared-module/keypad/__init__.h"
#endif
#if CIRCUITPY_RTC
#include "shared-bindings/rtc/__init__.h"
#endif

#if CIRCUITPY_DISPLAYIO
#include "board_display.h"
#include "shared-bindings/displayio/__init__.h"
#include "shared-module/displayio/__init__.h"
#include "shared-module/displayio/lifetime.h"     // displayio_on_vm_start, _on_vm_stop
#include "shared-bindings/supervisor/Runtime.h"
#if CIRCUITPY_PICODVI_AUDIOOUT
#include "common-hal/picodvi/AudioOut.h"           // picodvi_audioout_reset
#endif
#endif
#if CIRCUITPY_EPAPERDISPLAY
#include "shared-module/epaperdisplay/EPaperDisplay.h"
#endif

#if CIRCUITPY_STATUS_BAR
#include "supervisor/shared/status_bar.h"
#endif

#if MICROPY_ENABLE_PYSTACK
#include "py/pystack.h"
#include "supervisor/shared/safe_mode.h"

// The status LED (port/status_led.c: CircuitPython's status_leds.c, driven as main.c drives it).
void wasm_status_led_clear(void);
void wasm_status_led_window_begin(void);
void wasm_status_led_window_step(uint32_t elapsed_ms);
void wasm_status_led_window_end(void);
void wasm_status_led_stop(void);
void wasm_status_led_program_ended(bool exception, bool safe_mode);
void wasm_status_led_step(void);
void wasm_status_led_repl(void);
#include "supervisor/port.h"
#include "shared-bindings/microcontroller/ResetReason.h"
#include "supervisor/shared/translate/translate.h"
#include "supervisor/shared/tick.h"
#include "supervisor/port_heap.h"
#include "supervisor/shared/settings.h"
#endif

#include "supervisor/filesystem.h"
#include "lib/oofatfs/ff.h"
#include "supervisor/flash.h"                  // supervisor_flash_init_vfs (the saves partition)
#include "port/circuitpy_fat.h"
#include "shared-bindings/os/__init__.h"
void wasm_fat_seed(void);             // port/fat_seed.c
void wasm_fat_program_starts(void);   // port/fat_drive.c
void wasm_fat_watch_remount(void);
void wasm_card_export(void);          // port/sim_card.c
bool wasm_fat_image_blank(void);      // port/ram_flash.c
bool wasm_saves_blank(void);
uint8_t *wasm_saves_bytes(void);
#ifdef DEFAULT_SD_CARD_DETECT
void wasm_card_detect_init(void);     // port/sim_card.c: CircuitPython 11's SD card automount
void wasm_card_automount(void);
void wasm_card_check(void);
void wasm_card_relink(void);
#endif

// ── State ──

static bool _repl_initialized = false;

// Deep sleep (common-hal/alarm): code.py ends, the port waits for an alarm,
// then boots again with a fresh VM and runs the same file.
#if CIRCUITPY_ALARM
#include "shared-bindings/alarm/__init__.h"
#include "common-hal/alarm/__init__.h"

bool wasm_alarm_usb_power(void);        // common-hal/alarm: powered over USB (pretend sleep) or battery
void wasm_alarm_enter_deep_sleep(void);   // common-hal/alarm: pins reset, but for preserve_dios
void wasm_alarm_wake_reset(void);         // common-hal/alarm: a real deep sleep's wake resets the chip
#endif
void wasm_sleep_end(void);           // port/vm_abort.c: sleep checks (any time.sleep(), alarm or not)
static char _code_path[256];
static bool _waking;
static bool _rerun;               // supervisor.reload(): run _code_path again
#if CIRCUITPY_SUPERVISOR
// supervisor.set_next_code_file, as main.c's run_code_py acts on it: _base_path is the board's own program (the host's
// code.py, or the file a test runs in its place), run when no next file is set; _run_options the next-code options
// that applied to the run; _situation what ended it (main.c's next_code_stickiness_situation), applied at once when
// the board starts again by itself, else kept (_situation_pending) for the host's next start or the REPL.
#include "shared-bindings/supervisor/__init__.h"
#include "shared-bindings/os/__init__.h"
#include "shared-bindings/supervisor/Runtime.h"      // the run reason (auto-reload's)
#include "supervisor/shared/reload.h"
static char _base_path[256];
static uint8_t _run_options;
static uint8_t _situation;
static bool _situation_pending;
static uint8_t _pending_situation;
enum { RESTART_NONE, RESTART_RELOAD, RESTART_AT_ONCE, RESTART_AUTO_RELOAD };
static uint8_t _restart;          // the run ended so that the board starts again by itself (after its cleanup)
static bool _own_run;               // the board started this run by itself (an idle board's auto-reload)
static bool _board_run;           // the run was the board's program (not one of the hosts' helper programs)
#include "supervisor/port_heap.h"
#endif
static bool _has_run;             // a program or the REPL has used a VM (so the next program gets a fresh one)
static bool _vm_ran_program;      // a program has run on this VM (so the REPL after it gets a fresh one)
extern uint32_t wasm_frames_wanted_until_ms;    // port/main.c
#if CIRCUITPY_EPAPERDISPLAY
// A program has ended without a deep sleep: its e-paper display, given the terminal at the end,
// is refreshed to show it once its time between refreshes has passed (step_idle).
static bool _epaper_refresh_due;
#endif
static bool _boot_pending = true; // the chip has (re)started: boot.py runs before the first program

// VM pause/resume bookkeeping (port/vm_abort.c).
extern bool wasm_vm_pause_ready(void);
extern void wasm_vm_set_top(mp_code_state_t *cs);
extern mp_code_state_t *wasm_vm_take_resume(void);
extern mp_obj_t wasm_vm_interrupt_pause(void);

// The running program's top frame.
#if MICROPY_ENABLE_VM_ABORT
static mp_code_state_t *_code_state = NULL;
#endif

// A resumable run (a REPL statement, boot.py: see run_resumable) that hasn't ended yet.
static mp_code_state_t *_resumable_cs;
static bool _repl_busy;                 // a REPL statement is running (run_resumable)

// The board restarts (a soft reboot, a reset, a fresh VM for the next program) with a REPL
// statement or boot.py still paused in a sleep or an input(): it goes with the rest.  Left
// "busy", the prompt didn't answer until that sleep was over, and then carried the statement
// on: after a reset or a new run, on a heap that no longer held it.
static void drop_resumable(void) {
    _resumable_cs = NULL;
    _repl_busy = false;
    port_mem.wakeup_ms = 0;
}

#if CIRCUITPY_DISPLAYIO
static void displays_vm_stop(void);
static bool _displays_vm_stopped;       // displayio_on_vm_stop() has run for this VM (the program's end)
#endif

// As CircuitPython 11's cleanup_after_vm, first: the files left open are closed, the ones a global still holds too
// (gc_run_finalisers_first), while the buses and SD cards under them still work.  A pending reload or Ctrl-C is held
// off so it can't stop a close partway through.
static void close_files_first(void) {
    if (!gc_alloc_possible()) {
        return;
    }
    mp_obj_t pending_exception = MP_STATE_THREAD(mp_pending_exception);
    MP_STATE_THREAD(mp_pending_exception) = MP_OBJ_NULL;
    gc_run_finalisers_first();
    MP_STATE_THREAD(mp_pending_exception) = pending_exception;
}

// The VM is over (its displays have let go of it): whatever runs next gets a fresh one.
static bool vm_ended(void) {
    #if CIRCUITPY_DISPLAYIO
    return _displays_vm_stopped;
    #else
    return false;
    #endif
}

// The pins are reset (the end of a run, a soft reboot, a fresh VM), and with them what else
// CircuitPython resets then (main.c's cleanup_after_vm, a port's reset_port): a lock left on the
// board's bus singletons (reset_board_buses; since CircuitPython 11 board.I2C() and board.SPI() stay
// made, from VM to VM, their pins with them), the UARTs a program left open, and on a board with an
// AirLift the sockets a program left open on its ESP32 (closed, or the ESP32 reset if a program
// started a server on it), and a USB microphone's stream (usb_host_audio, as main.c's cleanup_after_vm).  A PWM output stops as its pin's role is released (port/hal.c).  A kept
// display's pins (its bus, its backlight), a board bus's and held ones keep theirs.
#if CIRCUITPY_BOARD_I2C || CIRCUITPY_BOARD_SPI || CIRCUITPY_BOARD_UART
#include "shared-module/board/__init__.h"
#if CIRCUITPY_HARDWAREKEY
#include "common-hal/hardwarekey/__init__.h"
#endif
#endif
void wasm_uart_reset(void);             // common-hal/busio/UART.c
#if CIRCUITPY_AIRLIFT
#include "shared-module/_airlift/transport.h"
#endif
#if CIRCUITPY_WEB_WORKFLOW
#include "supervisor/workflow.h"
#include "supervisor/shared/web_workflow/websocket.h"
#endif
#if CIRCUITPY_WIFI
#include "shared-bindings/wifi/__init__.h"
#endif
#if CIRCUITPY_USB_HOST_AUDIO
#include "shared-module/usb_host_audio/USBIn.h"
#endif
static void reset_run_pins(void) {
    #if CIRCUITPY_AIRLIFT
    airlift_user_reset();               // (main.c's cleanup_after_vm: the sockets code left open on the ESP32 closed)
    #endif
    // The program's sockets closed, as the ports' socket_user_reset does (the web workflow's stay), and the radio
    // turned off if the program started it (wifi_user_reset; one the web workflow started stays up).
    hw_net_reset(1);
    #if CIRCUITPY_WIFI
    wifi_user_reset();
    #endif
    #if CIRCUITPY_USB_HOST_AUDIO
    usb_host_audio_reset();
    #endif
    #if CIRCUITPY_BOARD_I2C || CIRCUITPY_BOARD_SPI || CIRCUITPY_BOARD_UART
    reset_board_buses();
    #endif
    #if CIRCUITPY_BUSIO
    wasm_uart_reset();
    #endif
    reset_all_pins();
    release_unclaimed_pin_roles();
}

// ── The status bar's text ──
// CircuitPython's own status bar (supervisor/shared/status_bar.c) asks what the board is doing: main.c's
// supervisor_execution_status(), here from what the port runs.  The file running ("code.py", "safemode.py", a next
// code file as it was set), "REPL" at the prompt, else, as a program ends, the line, file and type of the exception
// that ended it, or "Done".  Updated when main.c updates it: as a program starts and ends, and as the REPL starts and
// ends; suspended while boot.py and the raw REPL run.  The hosts' helper programs ("/." and "/__") aren't the
// board's: they leave it alone.
#if CIRCUITPY_STATUS_BAR
static const char *_status_file;            // NULL: nothing running
static char _status_file_name[64];
static bool _status_program;                // a program of the board's is running
static int _status_exception_line;          // > 0 only while the program's end is shown
static char _status_exception_file[33];     // (pyexec_result_t's 32 characters)
static qstr _status_exception_type;
static const char _status_repl[] = "REPL";

void supervisor_execution_status(void) {
    if (_status_file != NULL) {
        serial_write(_status_file);
    } else if (_status_exception_line > 0) {
        mp_printf(&mp_plat_print, "%d@%s %q", _status_exception_line, _status_exception_file, _status_exception_type);
    } else {
        serial_write_compressed(MP_ERROR_TEXT("Done"));
    }
}

// The board's program, safemode.py or a next code file starts.  main.c names the board's own as its list does
// ("code.py") and a next code file as it was set.
static void status_program_started(const char *path) {
    if (strncmp(path, "/.", 2) == 0 || strncmp(path, "/__", 3) == 0) {
        return;
    }
    strncpy(_status_file_name, cp_program_name(path), sizeof(_status_file_name) - 1);
    _status_file_name[sizeof(_status_file_name) - 1] = '\0';
    _status_file = _status_file_name;
    _status_program = true;
    supervisor_status_bar_update();
}

// It ended, before its cleanup (main.c's run_code_py): exc what ended it, or MP_OBJ_NULL.  An exception pyexec
// counts as unhandled (PYEXEC_UNHANDLED_EXCEPTION: not SystemExit, a reload or a deep sleep's request) shows its
// line, file and type until the next update, which says "Done" (main.c clears the exception at the cleanup).
static void status_program_ended(mp_obj_t exc) {
    if (!_status_program) {
        return;
    }
    _status_program = false;
    _status_file = NULL;
    _status_exception_line = 0;
    if (exc != MP_OBJ_NULL && mp_obj_is_exception_instance(exc)) {
        const mp_obj_type_t *type = mp_obj_get_type(exc);
        bool unhandled = !mp_obj_is_subclass_fast(MP_OBJ_FROM_PTR(type), MP_OBJ_FROM_PTR(&mp_type_SystemExit));
        #if CIRCUITPY_SUPERVISOR
        unhandled = unhandled && type != &mp_type_ReloadException;
        #endif
        #if CIRCUITPY_ALARM
        unhandled = unhandled && type != &mp_type_DeepSleepRequest;
        #endif
        size_t n, *values;
        mp_obj_exception_get_traceback(exc, &n, &values);
        if (unhandled && values != NULL) {
            _status_exception_line = values[1];
            strncpy(_status_exception_file, qstr_str(values[0]), sizeof(_status_exception_file) - 1);
            _status_exception_file[sizeof(_status_exception_file) - 1] = '\0';
            _status_exception_type = type->name;
        }
    }
    supervisor_status_bar_update();
    _status_exception_line = 0;
}

// boot.py: main.c suspends the bar while boot_out.txt is written (no "boot.py" on it), and its resume asks for an
// update, which says "Done" until code.py starts.
static bool _status_boot;

static void status_boot_started(void) {
    _status_boot = true;
    supervisor_status_bar_suspend();
}

static void status_boot_ended(void) {
    if (_status_boot) {
        _status_boot = false;
        supervisor_status_bar_resume();
    }
}

// The REPL: "REPL" at the friendly prompt.  main.c runs the raw REPL (Ctrl-A) with the bar suspended, after the
// friendly REPL's end ("Done"), and resumes it when the raw REPL returns.
static bool _status_raw;

static void status_repl_started(void) {
    if (pyexec_mode_kind == PYEXEC_MODE_RAW_REPL) {
        _status_raw = true;
        supervisor_status_bar_suspend();
        return;
    }
    _status_file = _status_repl;
    supervisor_status_bar_update();
}

static void status_repl_ended(void) {
    if (_status_raw) {
        _status_raw = false;
        supervisor_status_bar_resume();
    } else if (_status_file == _status_repl) {
        _status_file = NULL;
        supervisor_status_bar_update();
    }
}

// A character switched the REPL between friendly and raw (Ctrl-A, Ctrl-B).
static void status_repl_mode(void) {
    bool raw = pyexec_mode_kind == PYEXEC_MODE_RAW_REPL;
    if (raw && !_status_raw) {
        status_repl_ended();                // "Done"
        _status_raw = true;
        supervisor_status_bar_suspend();
    } else if (!raw && _status_raw) {
        _status_raw = false;
        supervisor_status_bar_resume();
        status_repl_started();              // "REPL"
    }
}
#else
static void status_program_started(const char *path) {
    (void)path;
}
static void status_program_ended(mp_obj_t exc) {
    (void)exc;
}
static void status_boot_started(void) {
}
static void status_boot_ended(void) {
}
static void status_repl_started(void) {
}
static void status_repl_ended(void) {
}
static void status_repl_mode(void) {
}
#endif

// ── Phase transitions ──

// (Once an error that nothing handled has stopped the board, port/main.c, nothing changes its
// phase: no program, REPL or reset starts.)
void port_step_start_code(void) {
    if (wasm_board_stopped()) {
        return;
    }
    #if CIRCUITPY_SUPERVISOR
    _own_run = false;                   // (the host's run: the host announces its end)
    autoreload_resume(AUTORELOAD_SUSPEND_REPL);
    autoreload_reset();                 // (an auto-reload still waiting: this run is the program's again already)
    #endif
    status_repl_ended();
    port_mem.state.phase = PHASE_CODE;
    port_mem.state.sub_phase = SUB_START_MP;
}

void port_step_start_repl(void) {
    if (wasm_board_stopped()) {
        return;
    }
    wasm_status_led_repl();             // (main.c 962-964: white at the REPL)
    port_mem.state.phase = PHASE_REPL;
    port_mem.state.sub_phase = 0;
    _repl_initialized = false;
}

void port_step_go_idle(void) {
    if (wasm_board_stopped()) {
        return;
    }
    #if CIRCUITPY_SUPERVISOR
    autoreload_resume(AUTORELOAD_SUSPEND_REPL);
    #endif
    status_repl_ended();
    port_mem.state.phase = PHASE_IDLE;
    port_mem.state.sub_phase = 0;
}

void port_step_soft_reboot(void) {
    if (wasm_board_stopped()) {
        return;
    }
    #if CIRCUITPY_SUPERVISOR
    autoreload_resume(AUTORELOAD_SUSPEND_REPL);
    #endif
    status_repl_ended();                // (before the cleanup, as main.c's: Ctrl-D at the prompt)
    status_program_ended(MP_OBJ_NULL);  // (a program the host stopped)
    drop_resumable();
    #if CIRCUITPY_DISPLAYIO
    displays_vm_stop();                 // (before the pins: a display that's kept keeps its own)
    #endif
    reset_run_pins();
    #if MICROPY_ENABLE_VM_ABORT
    _code_state = NULL;
    wasm_vm_set_top(NULL);
    #endif
    port_step_go_idle();
}

uint32_t port_step_phase(void) {
    return port_mem.state.phase;
}

// ── VM initialization (once) ──
//
// Mirrors _core_init() from ports/wasm/supervisor/supervisor.c.
// Called once from step_init on the first chassis_frame after port_init.
// The VM persists across code/REPL transitions (Option B).

// Power-on, as CircuitPython's main(): CIRCUITPY made and mounted (filesystem_init, static structures, no heap), a
// fresh drive's markers written, the host's folder copied in, before the first VM is sized from settings.toml
// (start_mp reads its CIRCUITPY_PYSTACK_SIZE and CIRCUITPY_HEAP_START_SIZE; here the first VM's sizes were read
// before the drive was there: found 2026-11-30 by the memory model's test).  A chip reset runs it again.
static bool fat_mounted;
static void power_on_mount(void) {
    bool fresh = wasm_fat_image_blank();
    #if CIRCUITPY_SAVES_PARTITION_SIZE > 0
    // A drive made without the saves partition (an image saved before the board had it): the saves formatted as
    // filesystem_init formats them with a fresh drive (FAT, labelled CPSAVES), so they're mounted at /saves.
    bool make_saves = !fresh && wasm_saves_blank();
    if (make_saves) {
        static fs_user_mount_t saves;
        memset(&saves, 0, sizeof(saves));
        supervisor_flash_init_vfs(&saves);
        saves.blockdev.offset = 0;
        saves.blockdev.size = CIRCUITPY_SAVES_PARTITION_SIZE;
        uint8_t working_buf[FF_MAX_SS];
        if (f_mkfs(&saves.fatfs, FM_FAT, 0, working_buf, sizeof(working_buf)) == FR_OK) {
            f_setlabel(&saves.fatfs, "CPSAVES");
        }
    }
    // A fresh CIRCUITPY with saves in the partition (a kept drive of another size, its files copied onto a fresh one
    // and its saves put back by the host): filesystem_init formats the saves with a fresh CIRCUITPY, so they go back
    // after it, and are mounted again.
    uint8_t *kept_saves = NULL;
    if (fresh && !wasm_saves_blank()) {
        kept_saves = malloc(CIRCUITPY_SAVES_PARTITION_SIZE);
        if (kept_saves) {
            memcpy(kept_saves, wasm_saves_bytes(), CIRCUITPY_SAVES_PARTITION_SIZE);
        }
    }
    #endif
    filesystem_init(true, false);
    fs_user_mount_t *v = circuitpy_fat();
    fat_mounted = true;
    #if CIRCUITPY_SAVES_PARTITION_SIZE > 0
    if (kept_saves) {
        memcpy(wasm_saves_bytes(), kept_saves, CIRCUITPY_SAVES_PARTITION_SIZE);
        free(kept_saves);
        for (mp_vfs_mount_t *m = MP_STATE_VM(vfs_mount_table); m != NULL; m = m->next) {
            if (m->len == 6 && !memcmp(m->str, "/saves", 6)) {
                f_mount(&((fs_user_mount_t *)MP_OBJ_TO_PTR(m->obj))->fatfs);    // (its cached sectors read again)
            }
        }
    }
    if (make_saves && v) {
        // Its mount point on CIRCUITPY and the note in it, as filesystem_init makes them with a fresh drive.
        static const char note[] = "A separate filesystem mounted at /saves will hide this file from Python."
            " Saves are visible via USB CPSAVES.\n";
        FIL fp;
        UINT w;
        f_mkdir(&v->fatfs, "/saves");
        if (f_open(&v->fatfs, &fp, "/saves/placeholder.txt", FA_WRITE | FA_CREATE_ALWAYS) == FR_OK) {
            f_write(&fp, note, sizeof(note) - 1, &w);
            f_close(&fp);
        }
    }
    #endif
    // A fresh drive gets the markers CircuitPython's filesystem_init writes on a board with USB (all ten have
    // it): empty files that tell a computer mounting the drive not to keep a change journal (macOS's
    // .fseventsd/no_log), index it (.metadata_never_index) or put a trash on it (.Trashes, .Trash-1000), so it
    // fills no small drive with junk.  Here they matter when a saved drive image (.img) is mounted by a host;
    // folder exports leave them out (the page's drive panel and MCP's export hide them: js/board.mjs,
    // mcp/simulator.mjs), so a program's os.listdir("/") is a board's.
    if (fresh && v) {
        FIL fp;
        static const char *const markers[] = { "/.fseventsd/no_log", "/.metadata_never_index", "/.Trashes", "/.Trash-1000" };
        f_mkdir(&v->fatfs, "/.fseventsd");
        for (size_t i = 0; i < MP_ARRAY_SIZE(markers); i++) {
            if (f_open(&v->fatfs, &fp, markers[i], FA_WRITE | FA_CREATE_ALWAYS) == FR_OK) {
                f_close(&fp);
            }
        }
    }
    #if WASM_HAS_SDCARDIO
    // A fresh drive on a board with sdcardio gets /sd (and its placeholder.txt), as CircuitPython's
    // filesystem_init makes it when built with its sdcardio (this port's sdcardio is a stand-in): the
    // mount point storage.mount needs.  Whether the board has a card slot or not (a Pico 2 W hasn't;
    // the PiCowbell Camera guides mount a card at /sd): it was WASM_SD_SLOT, the slot, until 405.
    if (fresh && v) {
        FIL fp;
        UINT w;
        static const char note[] = "SD cards mounted at /sd will hide this file from Python.\n";
        f_mkdir(&v->fatfs, "/sd");
        if (f_open(&v->fatfs, &fp, "/sd/placeholder.txt", FA_WRITE | FA_CREATE_ALWAYS) == FR_OK) {
            f_write(&fp, note, sizeof(note) - 1, &w);
            f_close(&fp);
        }
    }
    #endif
    wasm_fat_seed();                // the host's folder, once (the host writes the drive itself later)
    filesystem_set_internal_writable_by_usb(!wasm_drive_shared());
    #ifdef DEFAULT_SD_CARD_DETECT
    wasm_card_detect_init();        // (as filesystem_init's sdcardio_init and automount_sd_card)
    wasm_card_automount();
    #endif
}

// The VM's memory as CircuitPython's main.c has it (the memory model): the port heap (supervisor/shared/port.c,
// TLSF over the board's pool) set up once from power-on (main()'s port_heap_init; a chip reset restores this flag's
// power-on value, so it's set up again, as on a board), and each VM's Python stack and GC heap taken from it as
// start_mp's _allocate_memory takes them (CIRCUITPY_PYSTACK_SIZE, CIRCUITPY_HEAP_START_SIZE, or settings.toml's),
// given back as stop_mp gives them (vm_restart).
static bool _port_heap_ready;
static uint8_t *_vm_heap, *_vm_pystack;
static size_t _vm_pystack_size;

static uint8_t *vm_allocate(const char *env_key, size_t default_size, size_t *final_size) {
    *final_size = default_size;
    #if CIRCUITPY_SETTINGS_TOML
    mp_int_t size;
    // (main.c's _allocate_memory: settings.toml's sizes only out of safe mode, the build's in it.)
    if (get_safe_mode() == SAFE_MODE_NONE && settings_get_int(env_key, &size) == SETTINGS_OK && size > 0) {
        *final_size = size;
    }
    #else
    (void)env_key;                          // (a board without settings.toml, the CPX: its build's sizes, as main.c)
    #endif
    uint8_t *ptr = port_malloc(*final_size, false);
    #if CIRCUITPY_SETTINGS_TOML
    if (ptr == NULL) {
        *final_size = default_size;         // main.c: the build's size, if the setting's didn't fit
        ptr = port_malloc(default_size, false);
    }
    #endif
    if (ptr == NULL) {
        reset_into_safe_mode(SAFE_MODE_NO_HEAP);
    }
    return ptr;
}

#if CIRCUITPY_DISPLAYIO
static bool _board_initialized;         // board_init() has run since the chip started

// As CircuitPython 11's cleanup_after_vm: the displays a program made go (unless one is
// supervisor.runtime.display), the surviving ones let go of the VM's objects, and the primary one shows the terminal.
static void displays_vm_stop(void) {
    if (!_displays_vm_stopped) {
        displayio_on_vm_stop();
        #if CIRCUITPY_PICODVI_AUDIOOUT
        picodvi_audioout_reset();       // (reset_port's, right after it on a board: a kept framebuffer's AudioOut goes)
        #endif
        _displays_vm_stopped = true;
    }
}
#endif

static void core_init(void) {
    // The C stack check's limit: half of the 512 KB WebAssembly stack
    // (Makefile -z stack-size).  The Unix port's 40 KB was too tight here:
    // WebAssembly frames, with pointers spilled to the shadow stack
    // (wasm-opt --spill-pointers), are bigger than a board's native ones, so
    // importing a chain of 8 .py libraries (adafruit_rsa's) ran out.
    // Measured from the top of the WebAssembly stack (the linker's __stack_high, where every call
    // from the host starts), as a board measures from its linker's stack top (main.c,
    // port_stack_get_top).  It was a local here, wherever this ran: a host's drive call that
    // starts the VM before the first frame (port/fat_seed.c) runs it deeper than a frame's own
    // code, which then measured a negative depth, a huge one to the unsigned check: printing a
    // program's KeyboardInterrupt raised "maximum recursion depth exceeded".
    extern char __stack_high;
    mp_uint_t stack_size = 256 * 1024;
    mp_cstack_init_with_top(&__stack_high, stack_size);

    if (!_port_heap_ready) {
        port_heap_init();
        _port_heap_ready = true;
    }
    if (!fat_mounted) {
        power_on_mount();
        hw_net_reset(0);                // (the chip's start: its network stack starts empty)
    }
    #if MICROPY_ENABLE_PYSTACK
    _vm_pystack = vm_allocate("CIRCUITPY_PYSTACK_SIZE", CIRCUITPY_PYSTACK_SIZE, &_vm_pystack_size);
    #endif
    size_t heap_size = 0;
    _vm_heap = vm_allocate("CIRCUITPY_HEAP_START_SIZE", CIRCUITPY_HEAP_START_SIZE, &heap_size);
    gc_init(_vm_heap, _vm_heap + heap_size);
    #ifdef WASM_GC_STRESS_BYTES
    // The GC stress build (GC_STRESS=1, a test build): a collection after every WASM_GC_STRESS_BYTES allocated, as
    // gc.threshold(WASM_GC_STRESS_BYTES) would set it (py/modgc.c: the amount in blocks).
    MP_STATE_MEM(gc_alloc_threshold) = WASM_GC_STRESS_BYTES / MICROPY_BYTES_PER_GC_BLOCK;
    #endif
    extern void port_gc_vm_started(void);       // gccollect.c
    port_gc_vm_started();

    #if MICROPY_ENABLE_PYSTACK
    mp_pystack_init(_vm_pystack, _vm_pystack + _vm_pystack_size);
    #endif

    // As CircuitPython 11's start_mp: callbacks on the heap are queued again (vm_restart's
    // background_callback_reset refused them while the last heap went).
    background_callback_heap_ready();
    mp_init();

    #if WASM_USB_DEVICE
    // As the supervisor's usb_setup_with_vm (supervisor/shared/usb.c): usb_audio's singletons for this VM; and the
    // host enumerates the board on the first program after boot.py, over USB (port/usb_audio_sim.c).
    wasm_usb_device_vm_start(!_boot_pending);
    #endif

    // As a board's port_init, once as the chip starts (a chip reset puts the memory back, so again then): the pins as
    // at power-on; reset_all_pins claims those the chip never lets go of (an ESP32-S2's flash pins, a SAMD board's flash).
    // (Before CircuitPython 11 the start of each run reset the pins, this with them.)
    static bool chip_started = false;
    if (!chip_started) {
        reset_all_pins();
        #if CIRCUITPY_HARDWAREKEY
        // board.EFUSE_KEY0 to EFUSE_KEY5, from the host's eFuse blocks, as ports/espressif's port_init reads them.
        wasm_hardwarekey_init();
        #endif
        chip_started = true;
    }

    #if CIRCUITPY_DISPLAYIO
    // As CircuitPython 11's main(): board_init() once as the chip starts (a chip reset puts the memory back, so
    // again then): the board's built-in devices, board.DISPLAY among them, which outlive each VM.  Then, as
    // start_mp's end, the displays that survived the last VM get this one's references (their root groups, their
    // buses' proxies).
    if (!_board_initialized) {
        board_init();
        _board_initialized = true;
    }
    displayio_on_vm_start();
    _displays_vm_stopped = false;
    #endif

    #if CIRCUITPY_STATUS_BAR
    // Once, at power-on, as main.c's: supervisor.status_bar's console and display on (what boot.py sets reaches
    // code.py), and the bar's first text.
    static bool status_bar_set_up;
    if (!status_bar_set_up) {
        status_bar_set_up = true;
        supervisor_status_bar_init();
        supervisor_status_bar_start();
    }
    #endif

    // CIRCUITPY as on a board: CircuitPython's own FAT filesystem on its flash (here RAM:
    // port/ram_flash.c), made and mounted at power-on (power_on_mount, before the VM is sized, as
    // main.c's filesystem_init before start_mp); here each VM start re-mounts it (mp_init cleared the
    // mount table), keeping who has the drive (what boot.py decided) and its files.
    // CIRCUITPY stays mounted from one VM to the next, as on a board, whose filesystem_init runs once (main.c) and
    // whose stop_mp unmounts only the mounts on the heap (here vm_restart, before the heap goes); start_mp then goes
    // back to the root directory (common_hal_os_chdir("/"), which FatFs's own current directory follows).  So a file
    // the supervisor keeps open on it stays good: the terminal's own font (/fonts/terminal.lvfontbin), which a fresh
    // mount at each VM start (FatFs's f_mount again) made unreadable, leaving the terminal blank.  With nothing
    // mounted (power-on's mount failed) it's mounted here.
    if (MP_STATE_VM(vfs_mount_table) != NULL && filesystem_present()) {
        filesystem_flush();             // what the last VM wrote (boot.py's boot_out.txt)
        common_hal_os_chdir("/");
    } else {
        fs_user_mount_t *had = circuitpy_fat();
        uint16_t owner = had ? (had->blockdev.flags & (MP_BLOCKDEV_FLAG_USB_WRITABLE | MP_BLOCKDEV_FLAG_CONCURRENT_WRITE_PROTECTED)) : 0;
        filesystem_init(true, false);
        fs_user_mount_t *v = circuitpy_fat();
        if (v) {
            v->blockdev.flags = (v->blockdev.flags & ~(MP_BLOCKDEV_FLAG_USB_WRITABLE | MP_BLOCKDEV_FLAG_CONCURRENT_WRITE_PROTECTED)) | owner;
        }
    }
    #ifdef DEFAULT_SD_CARD_DETECT
    wasm_card_relink();
    #endif

    #if CIRCUITPY_WEB_WORKFLOW
    // As start_mp's first step on a board (with CIRCUITPY mounted, as there): the web workflow told of the VM's start
    // (supervisor/shared/workflow.c).  It starts once settings.toml has the network and a password; once started, a
    // reset closes the connection a browser had open, unless a request waits for the VM to end.
    supervisor_workflow_reset();
    #endif

    // sys.path as CircuitPython's main.c sets it: '', '/', '.frozen', '/lib',
    // so libraries in CIRCUITPY/lib import as they do on a board.
    mp_sys_path = mp_obj_new_list(0, NULL);
    mp_obj_list_append(mp_sys_path, MP_OBJ_NEW_QSTR(MP_QSTR_));
    mp_obj_list_append(mp_sys_path, MP_OBJ_NEW_QSTR(MP_QSTR__slash_));
    #if MICROPY_MODULE_FROZEN
    mp_obj_list_append(mp_sys_path, MP_OBJ_NEW_QSTR(MP_QSTR__dot_frozen));
    #endif
    mp_obj_list_append(mp_sys_path, MP_OBJ_NEW_QSTR(MP_QSTR__slash_lib));
    mp_obj_list_init(MP_OBJ_TO_PTR(mp_sys_argv), 0);

    port_mem.vm_flags |= VM_FLAG_INITIALIZED;
}

// For an export the host may call before the first frame and that needs the VM (the debugger's
// breakpoints, port/debugger.c): start it now, as port_step would at the first frame.
void wasm_vm_ensure_started(void) {
    if (!(port_mem.vm_flags & VM_FLAG_INITIALIZED)) {
        core_init();
    }
}

// ── Cleanup between runs (Option B) ──
//
// Targeted reset: release hardware claims, clear pending state.
// VM stays alive — GC heap, module cache, VFS, display all persist.

#if CIRCUITPY_WATCHDOG
#include "common-hal/watchdog/WatchDogTimer.h"
static bool _code_crashed;
#endif

#if CIRCUITPY_KEYPAD
// A board's scanners stop as its VM ends with the program (their finalisers; CircuitPython 11 has no keypad_reset).
// Here the VM outlives the program until the next run starts, so they're taken off the scan list as the run ends.
static void stop_keypad_scanners(void) {
    keypad_scanner_obj_t *scanner = MP_STATE_VM(keypad_scanners_linked_list);
    while (scanner) {
        keypad_scanner_obj_t *next = scanner->next;
        keypad_deregister_scanner(scanner);
        scanner = next;
    }
}
#endif

static void cleanup_between_runs(void) {
    #if CIRCUITPY_ATEXIT
    atexit_reset();     // a run's atexit functions are its own, as cleanup_after_vm resets them
    #endif
    #if CIRCUITPY_RTC
    rtc_reset();        // rtc.set_time_source() lasts one run, as on a board
    #endif
    #if CIRCUITPY_KEYPAD
    stop_keypad_scanners();     // stop scanners left over from the last run
    #endif
    MP_STATE_THREAD(mp_pending_exception) = MP_OBJ_NULL;
    #if MICROPY_ENABLE_VM_ABORT
    MP_STATE_VM(vm_abort) = false;
    #endif
    // (The pins aren't reset here: a VM that has run anything is restarted before the next run,
    // which resets them once its displays have let go of it; a fresh VM's only claims are its
    // displays'.)
}

// The mounts on the heap unmounted (which flushes them), as CircuitPython's stop_mp does before the heap goes; the
// static ones (CIRCUITPY, /saves, the automounted card) stay in the table.
static void unmount_heap_mounts(void) {
    mp_vfs_mount_t *vfs = MP_STATE_VM(vfs_mount_table);
    while (vfs != NULL) {
        if (gc_ptr_on_heap(vfs)) {
            mp_vfs_umount(vfs->obj);        // splices it out: start over
            vfs = MP_STATE_VM(vfs_mount_table);
            continue;
        }
        vfs = vfs->next;
    }
}

// A fresh GC heap and VM: for each program, as on a board, whose VM ends with the program.  The board's
// devices stay, as on a board; with reinit_board (CircuitPython only pretending to deep-sleep, over USB, with no
// display a program chose as supervisor.runtime.display) they're released and board_init() runs again, as main.c's
// fake sleep does.
static void vm_restart(bool reinit_board) {
    close_files_first();
    if (gc_alloc_possible()) {
        unmount_heap_mounts();          // (as stop_mp: the mounts that go with the heap, before it goes)
    }
    #if CIRCUITPY_DISPLAYIO
    displays_vm_stop();
    if (reinit_board) {
        common_hal_displayio_release_displays();
        board_deinit();
        _board_initialized = false;
    }
    #else
    (void)reinit_board;
    #endif
    #if CIRCUITPY_KEYPAD
    stop_keypad_scanners();
    #endif
    reset_run_pins();
    // As CircuitPython's stop_mp, before the heap goes: queued callbacks that are on it, or whose
    // data is, are dropped (the others stay queued).
    background_callback_reset();
    drop_resumable();                  // nothing paused outlives the heap
    wasm_vm_set_top(NULL);
    // The heap ends as CircuitPython's stop_mp ends it (gc_deinit): its finalisers run, so a file
    // the program left open is closed and what it wrote is kept, and the areas the heap grew by
    // are given back.  Starting a new heap over the old one (gc_init alone) did neither: the
    // areas stayed allocated and counted, run after run, until the heap could grow no more.
    if (gc_alloc_possible()) {
        gc_deinit();
        filesystem_flush();
    }
    port_free(_vm_heap);               // as stop_mp: the heap, then the Python stack, back to the port heap
    _vm_heap = NULL;
    #if MICROPY_ENABLE_PYSTACK
    port_free(_vm_pystack);
    _vm_pystack = NULL;
    #endif
    port_mem.vm_flags &= ~VM_FLAG_INITIALIZED;
    core_init();
    _vm_ran_program = false;
    #if CIRCUITPY_EPAPERDISPLAY
    if (reinit_board) {
        _epaper_refresh_due = false;    // the display was made anew
    }
    #endif
}

// ── A reset: a board's RESET button (the host's cp_hard_reset), or microcontroller.reset() ──
//
// The chip restarts: what runs stops at once (a silent SystemExit, scheduled as Ctrl-C's
// KeyboardInterrupt is, so it works inside a suspended sleep too), then at the next frame
// the pins, a fresh heap, VM and board, sleep memory cleared; the drive stays.  boot.py runs
// again before the next program, and the drive's code.py starts, as a board's does.
void wasm_alarm_sleep_memory_clear(void);   // common-hal/alarm/SleepMemory.c
static bool _reset_pending = false;
// What the chip's last reset was, for microcontroller.cpu.reset_reason (0: power-on,
// 1: microcontroller.reset(), 2: the RESET button): common-hal/microcontroller/Processor.c.
static uint8_t _reset_asked, _reset_cause;
uint8_t wasm_reset_cause(void) {
    return _reset_cause;
}
// After the host has put the memory back (port/chip_reset.c's cp_chip_power_on): what a board knows after its reset.
static bool _start_after_reset;
void wasm_set_reset_cause(uint8_t cause) {
    _reset_cause = cause;
}
// (A deep-sleep wake's chip reset: the alarm module is told it woke, _woke_reset, while the program starts as at any
// power-on, its file copied in.  _waking means something else: the same chip going on after a pretended sleep, which
// re-runs the program already loaded, _code_path, empty after the memory was put back.)
#if CIRCUITPY_ALARM
static bool _woke_reset;
#endif
void wasm_power_on_after_reset(bool waking) {
    #if CIRCUITPY_ALARM
    _woke_reset = waking;               // (a board without alarm has no deep sleep to wake from)
    #else
    (void)waking;
    #endif
    _start_after_reset = true;
}

static void schedule_reset(uint8_t cause) {
    if (wasm_board_stopped()) {
        return;
    }
    _reset_pending = true;
    _reset_asked = cause;
    if (port_mem.state.phase == PHASE_CODE) {
        mp_sched_exception(mp_obj_new_exception(&mp_type_SystemExit));
    }
}

// The part of a chip reset the host sees, done before the memory is put back: the pins' roles released, held
// pins let go on battery, the USB host told the board went.  What hard_reset() did besides (a fresh heap, VM and board,
// the watchdog off, alarm_reset, sleep memory cleared, the drive's owner, boot.py pending) the restored memory does by
// itself, and sleep memory now by the chip's rule (chips/<chip>/chip.h: an ESP32-S2 keeps it through
// microcontroller.reset() and the watchdog, which hard_reset() cleared).
static void chip_reset_teardown(void) {
    port_step_soft_reboot();            // the pins, a paused program's state; idle
    #if CIRCUITPY_ALARM
    alarm_reset();
    wasm_alarm_wake_reset();            // held pins go
    #endif
    #if WASM_USB_DEVICE
    wasm_usb_device_reset();            // the host sees the board go (port/usb_audio_sim.c)
    #endif
    port_step_go_idle();
}

// For cp_state(): a reset that's on its way counts as running, so a host doesn't take the
// moment between the program's end and the restart for the program having finished.
bool wasm_reset_pending(void) {
    extern uint32_t cp_chip_reset_pending(void);       // (and a chip reset, until the program starts again)
    return _reset_pending || _start_after_reset || cp_chip_reset_pending() != 0;
}

// microcontroller.reset(): common-hal/microcontroller.
void wasm_mcu_reset_request(void) {
    schedule_reset(1);
}

// reset_cpu's (supervisor/port.c), for a reset asked from C in the middle of a frame (safe mode's reset_into_safe_mode,
// from the VM's set-up or the USB checks): the chip reset begun now, as the dispatcher begins a pending one, since no
// program ends to let it.  The host puts the memory back after this frame, before another runs; without this the next
// frame's safe point collected over a half-made VM (a trap in gc_collect_root, 2026-12-01).
void wasm_reset_cpu_now(void) {
    _reset_pending = false;
    chip_reset_teardown();
    wasm_chip_reset_begin(1, 1);        // as microcontroller.reset()'s: a software reset (schedule_reset(1))
}

// A watchdog in RESET mode not fed in time (common-hal/watchdog): the board resets, its reason WATCHDOG.
void wasm_watchdog_reset_request(void) {
    schedule_reset(3);
}

__attribute__((export_name("cp_hard_reset")))
void cp_hard_reset(void) {
    schedule_reset(2);
}

// ── Frame dispatch ──

static uint32_t step_init(void) {
    if (!(port_mem.vm_flags & VM_FLAG_INITIALIZED)) {
        core_init();
    }
    port_step_go_idle();
    return RC_DONE;
}

#if CIRCUITPY_SUPERVISOR
static uint32_t idle_autoreload(void);
static uint32_t own_rerun(void);
#endif

static uint32_t step_idle(void) {
    wasm_status_led_step();             // (the end-of-program cycle: main.c's loop while it waits)
    #if CIRCUITPY_SUPERVISOR
    if (autoreload_pending()) {
        return idle_autoreload();
    }
    #endif
    #if CIRCUITPY_WEB_WORKFLOW && CIRCUITPY_SUPERVISOR
    // A key from the web workflow's serial page while the board waits, as main.c's loop takes any serial key: Ctrl-D
    // runs the program again, any other key enters the REPL (and is used up).  (The host's own keys are its own.)
    if (websocket_available()) {
        if (websocket_read_char() == CHAR_CTRL_D) {
            supervisor_set_run_reason(RUN_REASON_REPL_RELOAD);
            return own_rerun();
        }
        port_step_start_repl();
        return RC_YIELD;
    }
    #endif
    #if CIRCUITPY_EPAPERDISPLAY
    // As CircuitPython's main.c does while it waits after a program that ended without a deep
    // sleep (maybe_refresh_epaperdisplay): the e-paper display is refreshed to the terminal, so
    // what the program printed, an error among it, can be read on the glass.  Once: when the
    // display's time between refreshes has passed.  Not after a deep sleep (the picture stays),
    // and not once another run, the REPL or a reset has begun (they clear it).
    if (_epaper_refresh_due) {
        // Nothing runs, so a Ctrl-C left waiting has nothing to stop, and would only cut the
        // refresh's waits for the panel short.
        MP_STATE_THREAD(mp_pending_exception) = MP_OBJ_NULL;
        if (maybe_refresh_epaperdisplay() == 0) {
            _epaper_refresh_due = false;
        }
    }
    #endif
    return RC_DONE;
}

// Frames go on with the board idle while an e-paper display has a refresh to make or to finish
// (its stop sequence is sent from a background task once the panel is no longer busy).
// The web workflow up (its network joined: the AirLift's transport in use, or the radio's sockets open): an idle board
// keeps its frames, so the workflow's background pass answers browsers while it waits, as a board's does.
bool wasm_workflow_wants_frames(void) {
    #if CIRCUITPY_WEB_WORKFLOW && CIRCUITPY_AIRLIFT
    return airlift_transport_active();
    #elif CIRCUITPY_WEB_WORKFLOW
    extern bool wasm_socketpool_sim_open(void);
    return wasm_socketpool_sim_open();
    #else
    return false;
    #endif
}

bool wasm_epaper_wants_frames(void) {
    #if CIRCUITPY_EPAPERDISPLAY
    if (_epaper_refresh_due) {
        return true;
    }
    // (With the board idle, the only displays are the ones that outlive a program: the primary one, the MagTag's.)
    mp_obj_t primary = displayio_primary_display_native();
    if (primary != MP_OBJ_NULL && mp_obj_get_type(primary) == &epaperdisplay_epaperdisplay_type
        && ((epaperdisplay_epaperdisplay_obj_t *)MP_OBJ_TO_PTR(primary))->epaper.refreshing) {
        return true;
    }
    #endif
    return false;
}

// ── boot_out.txt ──
// As CircuitPython's main.c writes it at each boot (power-on, the reset
// button, a real deep sleep's wake), whether or not there's a boot.py: the
// version, the board ID and the chip's UID, then "boot.py output:" and what
// boot.py printed (errors too), capped at 512 bytes.  It's rewritten only
// when it has changed.  The version lines go only to the file: the console
// here is a terminal opened after the board started, so it shows boot.py's
// output (with its "boot.py output:" line) but not the lines before it.
extern vstr_t *wasm_boot_output;     // supervisor/micropython.c
static vstr_t _boot_text;
static char _boot_buf[512];

static void boot_output_begin(void) {
    // As CircuitPython's main.c: "Allow boot.py access to CIRCUITPY, and allow writes to
    // boot_out.txt" (until boot_output_end).
    if (filesystem_circuitpy()) {
        filesystem_set_ignore_write_protection(circuitpy_fat(), true);
    }
    vstr_init_fixed_buf(&_boot_text, sizeof(_boot_buf), _boot_buf);
    #ifdef CIRCUITPY_BOARD_ID
    const char *board_id = CIRCUITPY_BOARD_ID;
    #else
    const char *board_id = "wasm";
    #endif
    // The newlines as CircuitPython writes them: everything it prints goes through
    // the cooked output, which makes "\n" "\r\n".
    vstr_printf(&_boot_text, "%s\r\nBoard ID:%s\r\n", MICROPY_FULL_VERSION_INFO, board_id);
    #if CIRCUITPY_MICROCONTROLLER && COMMON_HAL_MCU_PROCESSOR_UID_LENGTH > 0
    uint8_t raw_id[COMMON_HAL_MCU_PROCESSOR_UID_LENGTH];
    common_hal_mcu_processor_get_uid(raw_id);
    vstr_add_str(&_boot_text, "UID:");
    for (size_t i = 0; i < COMMON_HAL_MCU_PROCESSOR_UID_LENGTH; i++) {
        vstr_printf(&_boot_text, "%02X", raw_id[i]);
    }
    vstr_add_str(&_boot_text, "\r\n");
    #endif
    #ifdef WASM_BOOT_INFO_MAC
    // port_boot_info(): an ESP32 board writes its Wi-Fi MAC address.
    static const uint8_t mac[6] = WASM_BOOT_INFO_MAC;
    vstr_add_str(&_boot_text, "MAC");
    for (size_t i = 0; i < 6; i++) {
        vstr_printf(&_boot_text, ":%02X", mac[i]);
    }
    vstr_add_str(&_boot_text, "\r\n");
    #endif
    wasm_boot_output = &_boot_text;
}

static void boot_output_end(void) {
    wasm_boot_output = NULL;
    wasm_fat_program_starts();         // boot.py has decided who has the drive: the baseline
    // On the FAT drive itself, as CircuitPython's main.c writes it (FatFs; only when it differs).
    {
        fs_user_mount_t *vfs = circuitpy_fat();
        if (vfs == NULL) {
            return;
        }
        FIL fp;
        if (f_open(&vfs->fatfs, &fp, "/boot_out.txt", FA_READ) == FR_OK) {
            char old_text[sizeof(_boot_buf) + 1];
            UINT n = 0;
            FRESULT r = f_read(&fp, old_text, sizeof(old_text), &n);
            f_close(&fp);
            if (r == FR_OK && n == _boot_text.len && memcmp(old_text, _boot_text.buf, n) == 0) {
                filesystem_set_ignore_write_protection(vfs, false);
                wasm_fat_program_starts();
                return;
            }
        }
        // (boot.py's run ignores the write protection, as main.c has it: see boot_output_begin.)
        if (f_open(&vfs->fatfs, &fp, "/boot_out.txt", FA_WRITE | FA_CREATE_ALWAYS) == FR_OK) {
            UINT w = 0;
            f_write(&fp, _boot_text.buf, _boot_text.len, &w);
            f_close(&fp);
        }
        filesystem_set_ignore_write_protection(vfs, false);
        filesystem_flush();
        wasm_fat_program_starts();     // boot.py has decided who has the drive: the baseline
        return;
    }
    // Write it only when it differs from what's there (a board spares its flash).
    FILE *f = fopen("/boot_out.txt", "rb");
    if (f != NULL) {
        char old[sizeof(_boot_buf) + 1];
        size_t n = fread(old, 1, sizeof(old), f);
        fclose(f);
        if (n == _boot_text.len && memcmp(old, _boot_text.buf, n) == 0) {
            return;
        }
    }
    f = fopen("/boot_out.txt", "wb");
    if (f != NULL) {
        fwrite(_boot_text.buf, 1, _boot_text.len, f);
        fclose(f);
    }
}

// ── Resumable runs: REPL statements and boot.py ──
// They run as code.py does (step_code's SUB_EXECUTE): across frames, so
// time.sleep() pauses, input() waits for a line, a long loop doesn't block
// the page, and Ctrl-C stops them.  run_resumable() does one frame's worth;
// it returns true when the program has finished, with *exc the exception it
// raised (or MP_OBJ_NULL).  When the VM aborts (its budget is spent, or a
// call paused), it doesn't return: the next frame calls it again.
static void start_resumable(mp_code_state_t *cs) {
    _resumable_cs = cs;
    wasm_vm_set_top(cs);                // frames chained to this one may pause
}

static bool run_resumable(mp_obj_t *exc) {
    *exc = MP_OBJ_NULL;
    // Ctrl-C or a reset ends a paused sleep or input() at once (it's raised there).
    mp_obj_t interrupt = wasm_vm_interrupt_pause();
    if (interrupt == MP_OBJ_NULL) {
        if (port_mem.wakeup_ms > 0 && mp_hal_ticks_ms() < port_mem.wakeup_ms) {
            return false;
        }
        port_mem.wakeup_ms = 0;
        if (!wasm_vm_pause_ready()) {
            return false;
        }
    }
    wasm_sleep_end();
    mp_code_state_t *top = _resumable_cs;
    mp_code_state_t *cs = wasm_vm_take_resume();
    if (cs == NULL) {
        cs = top;
    }
    mp_globals_set(cs->fun_bc->context->module.globals);
    mp_vm_return_kind_t kind = mp_execute_bytecode(cs, interrupt);
    if (kind == MP_VM_RETURN_EXCEPTION) {
        *exc = top->state[0];
    }
    _resumable_cs = NULL;
    wasm_vm_set_top(NULL);
    #if MICROPY_ENABLE_PYSTACK
    // The run is over: its top frame comes off the Python stack (cp_compile_* put it there, and
    // nothing takes it off as a function's caller would).  Left there, a REPL session's
    // statements filled the stack.
    mp_pystack_free(top);
    #endif
    return true;
}

// MICROPY_PORT_REPL_EXECUTE (shared/runtime/pyexec.c): take a finished REPL
// statement and run it across frames (step_repl).  False if it doesn't
// compile (the error is printed): pyexec shows the prompt again itself.
bool wasm_repl_execute(struct _vstr_t *line, int kind) {
    mp_code_state_t *cs = cp_compile_str(vstr_str(line), vstr_len(line), (mp_parse_input_kind_t)kind);
    if (cs == NULL) {
        return false;
    }
    start_resumable(cs);
    _repl_busy = true;
    return true;
}

// Is Python running (code.py, boot.py, a REPL statement)?  Then a typed Ctrl-C
// interrupts it (cp_serial_push), as on a board.
bool port_python_running(void) {
    return port_mem.state.phase == PHASE_CODE || _repl_busy;
}

// ── step_code: Option 3 (abort-resume) ──

#if MICROPY_ENABLE_VM_ABORT

// ── Safe mode ──
// As CircuitPython's main(), once per start (a chip reset restores _safe_mode_decided, and safe_mode.c's reason, to
// their power-on values): no CIRCUITPY gives NO_CIRCUITPY; a reason in the saved word (port/chip_reset.c, kept by a
// chip reset) gives safe mode at once, the word cleared to its guard; otherwise, unless the reset was the watchdog's or
// a brown-out (safe_mode.c's wait_for_safe_mode_reset), the start-up window: the word set to USER for its time, so a
// reset in it starts the next run in safe mode.  CircuitPython waits in a loop; here the window is a sub-phase, the
// frames going on.  Its time: settings.toml's CIRCUITPY_SAFE_MODE_DELAY (1 s by default, 0 allowed), or none when a
// host asks (cp_set_safe_mode_wait(0): the tests' option, not a board's).
// (safe_mode.c's own, defined in the .c file, not its header: lines 29-30.)
#define SAFE_MODE_DATA_GUARD 0xad0000af
#define SAFE_MODE_DATA_GUARD_MASK 0xff0000ff
static bool _status_exception;          // the program ended with an unhandled exception (not SystemExit): red
static uint64_t _safe_mode_window_start;

static bool _safe_mode_decided;
static bool _safemode_py_done;          // safemode.py's turn this start (main.c's run_safemode_py)
static bool _safemode_py_running;       // it's the resumable run in SUB_BOOT_PY (not boot.py)
static bool _safe_mode_wait = true;
static uint64_t _safe_mode_window_end;

__attribute__((export_name("cp_set_safe_mode_wait")))
void cp_set_safe_mode_wait(int wait) {
    _safe_mode_wait = wait != 0;
}

// The reason the board is in safe mode (safe_mode_t), 0 when it isn't: for the hosts, which leave out "Code done
// running." when no code ran.
__attribute__((export_name("cp_safe_mode_reason")))
uint32_t cp_safe_mode_reason(void) {
    return (uint32_t)get_safe_mode();
}

// What main.c prints once the board's program has ended and the board waits for a key (run_code_py's end, then
// print_code_py_status_message, print_safe_mode_message and the prompt), through the serial output, so the board's
// own screen shows it too.  The hosts call it when a program they ran as the board's has ended.  In safe mode no
// code ran: no "Code done running.", and the reason after the auto-reload line.
__attribute__((export_name("cp_announce_end")))
void cp_announce_end(void) {
    safe_mode_t safe_mode = get_safe_mode();
    if (safe_mode == SAFE_MODE_NONE) {
        serial_write_compressed(MP_ERROR_TEXT("\nCode done running.\n"));
    }
    #if CIRCUITPY_SUPERVISOR
    if (autoreload_is_enabled()) {
        serial_write_compressed(
            MP_ERROR_TEXT("Auto-reload is on. Simply save files over USB to run them or enter REPL to disable.\n"));
    } else {
        serial_write_compressed(MP_ERROR_TEXT("Auto-reload is off.\n"));
    }
    #endif
    if (safe_mode != SAFE_MODE_NONE) {
        serial_write_compressed(MP_ERROR_TEXT("Running in safe mode! Not running saved code.\n"));
        print_safe_mode_message(safe_mode);
    }
    serial_write("\r\n");
    serial_write_compressed(MP_ERROR_TEXT("Press any key to enter the REPL. Use CTRL-D to reload.\n"));
}

// Whether the start-up window is open now: the hosts wait it out before saying what a program did (the MCP's tools:
// with a board's 1 s they reported the drive's owner before boot.py had run, 2026-12-01).
__attribute__((export_name("cp_safe_mode_window_open")))
uint32_t cp_safe_mode_window_open(void) {
    return port_mem.state.phase == PHASE_CODE && port_mem.state.sub_phase == SUB_SAFE_MODE_WINDOW;
}

// True when the start-up window must run first.
static bool safe_mode_decide(void) {
    _safe_mode_decided = true;
    wasm_status_led_clear();            // (main.c 1002-1004: the status LED cleared at the start)
    if (!filesystem_present()) {
        set_safe_mode(SAFE_MODE_NO_CIRCUITPY);
        return false;
    }
    uint32_t word = port_get_saved_word();
    if ((word & SAFE_MODE_DATA_GUARD_MASK) == SAFE_MODE_DATA_GUARD) {
        safe_mode_t reason = (word & ~SAFE_MODE_DATA_GUARD_MASK) >> 8;
        if (reason != SAFE_MODE_NONE) {
            port_set_saved_word(SAFE_MODE_DATA_GUARD);
            set_safe_mode(reason);
            return false;
        }
    }
    mcu_reset_reason_t why = common_hal_mcu_processor_get_reset_reason();
    if (why == MCU_RESET_REASON_BROWNOUT || why == MCU_RESET_REASON_WATCHDOG || why == MCU_RESET_REASON_RESCUE_DEBUG) {
        return false;
    }
    uint32_t delay_ms = 1000;
    #if CIRCUITPY_SETTINGS_TOML
    mp_float_t delay_s = 1.0f;
    settings_get_float("CIRCUITPY_SAFE_MODE_DELAY", &delay_s);
    if (delay_s >= 0.0f && delay_s <= (mp_float_t)UINT32_MAX / 1000) {
        delay_ms = (uint32_t)(delay_s * 1000);
    }
    #endif
    if (!_safe_mode_wait || delay_ms == 0) {
        return false;
    }
    port_set_saved_word(SAFE_MODE_DATA_GUARD | (SAFE_MODE_USER << 8));
    _safe_mode_window_start = supervisor_ticks_ms64();
    _safe_mode_window_end = _safe_mode_window_start + delay_ms;
    wasm_status_led_window_begin();     // (safe_mode.c: the window's yellow)
    return true;
}

// The decision, then auto-reload as main.c leaves it: on (supervisor/port.c's power-on value) unless the board starts
// in safe mode, where main.c doesn't turn it on ("Auto-reload is off.").  A reset in the window starts again.
static bool safe_mode_start(void) {
    bool window = safe_mode_decide();
    if (get_safe_mode() != SAFE_MODE_NONE) {
        autoreload_disable();
    }
    return window;
}

// The program's end, for the status LED's cycle (not the hosts' helper programs, which a board doesn't run).
static void status_led_program_ended(void) {
    if (strncmp(_code_path, "/.", 2) != 0 && strncmp(_code_path, "/__", 3) != 0) {
        wasm_status_led_program_ended(_status_exception, get_safe_mode() != SAFE_MODE_NONE);
    }
}

#if CIRCUITPY_SUPERVISOR
// The next code file's configuration kept or dropped after a run, as main.c does once the board stops waiting: kept
// if it was set during the run, or if it's sticky for how the run ended (situation).
static void apply_situation(uint8_t situation) {
    if (next_code_configuration != NULL && (next_code_configuration->options & situation) == 0) {
        port_free(next_code_configuration);
        next_code_configuration = NULL;
    }
}

static bool is_helper_program(const char *path) {
    return strncmp(path, "/.", 2) == 0 || strncmp(path, "/__", 3) == 0;
}

static bool is_board_program(const char *path) {
    static const char *const names[] = { "/code.txt", "/code.py", "/main.py", "/main.txt" };
    for (size_t i = 0; i < MP_ARRAY_SIZE(names); i++) {
        if (strcmp(path, names[i]) == 0) {
            return true;
        }
    }
    return false;
}

// The file a run of the board's program runs, as main.c's run_code_py chooses it: the next code file, if one is set
// (in its working directory; "<file> not found." and the board's own if it isn't there), else the board's own.  The
// board's program: code.py (the host's), or after a reload whatever the host ran in its place (a test's file).  A
// host's start of it after a run that ended is a reload (the page's Run saves code.py, as a computer's write does;
// Ctrl-D): the last run's end and the reload decide whether the next code file is still set.  The hosts' own helper
// programs, and other files they run, leave it alone.
static void choose_program(void) {
    if (_waking) {
        return;                         // (a deep sleep's wake runs the same file again)
    }
    _run_options = 0;
    strcpy(_code_path, _base_path);
    _board_run = !is_helper_program(_base_path) && (_rerun || is_board_program(_base_path));
    if (!_board_run) {
        return;
    }
    if (_situation_pending) {
        apply_situation(_pending_situation | SUPERVISOR_NEXT_CODE_OPT_STICKY_ON_RELOAD);
        _situation_pending = false;
    }
    if (next_code_configuration == NULL) {
        return;
    }
    next_code_configuration->options &= ~SUPERVISOR_NEXT_CODE_OPT_NEWLY_SET;
    _run_options = next_code_configuration->options;
    const char *file = next_code_configuration->filename;
    if (file[0] == '\0') {
        return;
    }
    if (next_code_configuration->working_directory != NULL) {
        common_hal_os_chdir(next_code_configuration->working_directory);
    }
    if (mp_import_stat(file) != MP_IMPORT_STAT_FILE) {
        mp_printf(&mp_plat_print, "%s", file);
        serial_write_compressed(MP_ERROR_TEXT(" not found.\n"));
        return;
    }
    strncpy(_code_path, file, sizeof(_code_path) - 1);
    _code_path[sizeof(_code_path) - 1] = '\0';
}
#endif

// The end of a run, its cleanup done: the board starts again by itself (supervisor.reload(), or the next code file's
// reload_on_success or reload_on_error: main.c's loop, without its wait), with what main.c prints (run_code_py's
// "Code done running.", then the loop's "soft reboot"), or waits (idle) for its host, which prints the end of the
// program.
#if CIRCUITPY_SUPERVISOR
// ── Auto-reload, as CircuitPython's supervisor/shared/reload.c and main.c have it ──
// A write to CIRCUITPY from inside the board (the web workflow's file API) triggers it.  With auto-reload on and
// nothing holding it off (the REPL; the web workflow while a file comes in), a running program stops with a reload,
// and the board waits until CIRCUITPY_AUTORELOAD_DELAY_MS have passed since the last write, then runs the program
// again.  An idle board (after "Press any key ...") does the same without the stop.  (supervisor.runtime.autoreload
// is supervisor/port.c's; the hosts' own saves run the program again themselves.)
static uint32_t _autoreload_suspended;
static uint32_t _last_autoreload_trigger;
#ifndef CIRCUITPY_AUTORELOAD_DELAY_MS
#define CIRCUITPY_AUTORELOAD_DELAY_MS 750   // (py/circuitpy_mpconfig.h's)
#endif

void autoreload_suspend(uint32_t suspend_reason_mask) {
    _autoreload_suspended |= suspend_reason_mask;
}

void autoreload_resume(uint32_t suspend_reason_mask) {
    _autoreload_suspended &= ~suspend_reason_mask;
}

bool autoreload_is_suspended(uint32_t suspend_reason_mask) {
    return (_autoreload_suspended & suspend_reason_mask) != 0;
}

void autoreload_reset(void) {
    _last_autoreload_trigger = 0;
}

bool autoreload_pending(void) {
    return _last_autoreload_trigger > 0;
}

bool autoreload_ready(void) {
    if (_last_autoreload_trigger == 0 || _autoreload_suspended != 0) {
        return false;
    }
    return supervisor_ticks_ms32() - _last_autoreload_trigger > CIRCUITPY_AUTORELOAD_DELAY_MS;
}

void autoreload_trigger(void) {
    if (!autoreload_is_enabled() || _autoreload_suspended != 0) {
        return;
    }
    bool reload_initiated = autoreload_pending();
    _last_autoreload_trigger = supervisor_ticks_ms32();
    if (_last_autoreload_trigger == 0) {
        _last_autoreload_trigger = 1;
    }
    if (reload_initiated) {
        return;
    }
    if (port_mem.state.phase == PHASE_CODE && port_mem.state.sub_phase == SUB_EXECUTE) {
        reload_initiate(RUN_REASON_AUTO_RELOAD);    // (the reload exception stops the program)
    } else {
        supervisor_set_run_reason(RUN_REASON_AUTO_RELOAD);
    }
}

// The board starts again by itself, as main.c's loop does after a reload: "soft reboot", then a fresh VM runs the
// program again (or the next code file).
static uint32_t reload_now(void) {
    mp_printf(&mp_plat_print, "soft reboot\n");
    _restart = RESTART_NONE;
    if (_board_run) {
        apply_situation(_situation);
    }
    _situation_pending = false;
    // (What the run left is let go before its heap goes, as at any program's start: its atexit functions' list
    // is on that heap.  The reload used to restart the VM first, and freeing that list from the new heap hung
    // the board: Fruit Jam OS's launcher, which registers one, starting an app.)
    cleanup_between_runs();
    vm_restart(false);
    _waking = false;
    _rerun = true;
    port_mem.state.phase = PHASE_CODE;
    port_mem.state.sub_phase = SUB_START_MP;
    return RC_YIELD;
}

// An idle board's auto-reload, as main.c's wait after "Press any key ..." ends: once the delay after the last write has
// passed, the board's program runs again ("soft reboot"), without its host.  The board's program is the one the host
// last ran in code.py's place, else code.py's list (main.c's run_code_py) as on a board.  Its end is announced here.
static uint32_t idle_autoreload(void) {
    if (!autoreload_ready()) {
        return RC_DONE;
    }
    autoreload_reset();
    return own_rerun();
}

// The board runs its program again by itself (an idle board's auto-reload; Ctrl-D from the web workflow's serial
// page, which no host sees), and announces its end itself.
static uint32_t own_rerun(void) {
    if (_base_path[0] == '\0' || is_helper_program(_base_path)) {
        static const char *const names[] = { "/code.txt", "/code.py", "/main.py", "/main.txt" };
        strcpy(_base_path, "/code.py");
        for (size_t i = 0; i < MP_ARRAY_SIZE(names); i++) {
            if (mp_import_stat(names[i]) == MP_IMPORT_STAT_FILE) {
                strcpy(_base_path, names[i]);
                break;
            }
        }
    }
    strcpy(_code_path, _base_path);
    _own_run = true;
    status_repl_ended();
    return reload_now();
}
#endif

static uint32_t end_of_run(void) {
    #if CIRCUITPY_SUPERVISOR
    if (_restart == RESTART_AUTO_RELOAD) {
        // As main.c: its words for a program auto-reload stopped, then its loop's wait until the delay after the last
        // write has passed (no "Press any key" meanwhile), in the code phase still; then the reload (SUB_AUTORELOAD_WAIT).
        serial_write_compressed(MP_ERROR_TEXT("\nCode stopped by auto-reload. Reloading soon.\n"));
        port_mem.state.sub_phase = SUB_AUTORELOAD_WAIT;
        return RC_YIELD;
    }
    if (_restart != RESTART_NONE) {
        serial_write_compressed(MP_ERROR_TEXT("\nCode done running.\n"));
        return reload_now();
    }
    if (_board_run) {
        _situation_pending = true;      // (applied at the host's next start of the board's program, or the REPL)
        _pending_situation = _situation;
    }
    #endif
    status_led_program_ended();
    port_step_go_idle();
    #if CIRCUITPY_SUPERVISOR
    if (_own_run) {
        _own_run = false;
        cp_announce_end();              // (a run the board started: no host announces it)
    }
    #endif
    return RC_DONE;
}

static uint32_t step_code(void) {
    switch (port_mem.state.sub_phase) {
    case SUB_SAFE_MODE_WINDOW:
        // A reset in the window (the RESET button, microcontroller.reset()): leave the code phase at once, so the reset
        // is done now (the dispatcher does it outside PHASE_CODE), the saved word still USER: safe mode at the next start.
        // (It used to wait for the program, which the window precedes: the window ran out, cleared the word, then
        // code.py started and the reset ended it, without a reason.)
        if (_reset_pending) {
            wasm_status_led_window_end();
            port_step_go_idle();
            return RC_YIELD;
        }
        if (supervisor_ticks_ms64() < _safe_mode_window_end) {
            wasm_status_led_window_step((uint32_t)(supervisor_ticks_ms64() - _safe_mode_window_start));
            return RC_YIELD;
        }
        wasm_status_led_window_end();
        port_set_saved_word(SAFE_MODE_DATA_GUARD);      // the window passed with no reset: no reason
        port_mem.state.sub_phase = SUB_START_MP;
        return RC_YIELD;
    case SUB_START_MP:
        // The first program after a start: safe mode's decision, and the start-up window before boot.py (not before the
        // hosts' own helper programs, "/." and "/__").
        if (_boot_pending && !_safe_mode_decided && strncmp(port_input_buf(), "/.", 2) != 0 && strncmp(port_input_buf(), "/__", 3) != 0) {
            if (safe_mode_start()) {
                port_mem.state.sub_phase = SUB_SAFE_MODE_WINDOW;
                return RC_YIELD;
            }
        }
        #if CIRCUITPY_EPAPERDISPLAY
        _epaper_refresh_due = false;    // a run begins: the last one's terminal isn't shown now
        #endif
        #ifdef DEFAULT_SD_CARD_DETECT
        wasm_card_check();              // a card put in or taken out since (port/sim_card.c's wasm_card_watch)
        #endif
        wasm_fat_program_starts();      // who has the drive (port/fat_drive.c)
        // Targeted cleanup + compile OUTSIDE the abort boundary.
        // Compilation is synchronous C code that runs to completion.
        // Only bytecode execution (SUB_EXECUTE) is abort-resumable.
        cleanup_between_runs();
        if (!_waking && !_rerun && (_has_run || vm_ended())) {
            // Every run starts with a fresh VM, as on a board (each reload
            // restarts it): nothing carries over from the last program, such
            // as modules it imported or objects holding pins that were reset.
            vm_restart(false);
        }
        if (!_waking && !_rerun) {
            // A new run: remember the file, so a deep-sleep wake can run it again.
            strncpy(_code_path, port_input_buf(), sizeof(_code_path) - 1);
            _code_path[sizeof(_code_path) - 1] = '\0';
            #if CIRCUITPY_SUPERVISOR
            strcpy(_base_path, _code_path);
            #endif
        _status_exception = false;
        if (strncmp(_code_path, "/.", 2) != 0 && strncmp(_code_path, "/__", 3) != 0) {
            wasm_status_led_stop();             // (main.c: off and released while the program runs)
        }
        }
        // boot.py, as a board runs it: once after the chip starts (power-on,
        // the reset button, a real deep sleep's wake), before the first
        // program, in a VM of its own, across frames as code.py runs.  (Not
        // before the host's own helper programs, whose names start with "/."
        // or "/__": MCP's exec, the board speed's measuring.)
        if (_boot_pending && strncmp(_code_path, "/.", 2) != 0 && strncmp(_code_path, "/__", 3) != 0) {
            // safemode.py first (main.c's run_safemode_py): in safe mode, not for USER (a reset in the window), and with
            // a filesystem; once per start, in a VM of its own, across frames as boot.py.  An error in it, or one that
            // stops it compiling, makes the reason SAFEMODE_PY_ERROR.
            safe_mode_t sm = get_safe_mode();
            if (!_safemode_py_done && sm != SAFE_MODE_NONE && sm != SAFE_MODE_USER && filesystem_present()) {
                _safemode_py_done = true;
                const char *name = mp_import_stat("/safemode.py") == MP_IMPORT_STAT_FILE ? "/safemode.py"
                    : mp_import_stat("/safemode.txt") == MP_IMPORT_STAT_FILE ? "/safemode.txt" : NULL;
                if (name != NULL) {
                    // "safemode.py output:" and the bar's "safemode.py", as maybe_run_list gives any program it runs
                    mp_printf(&mp_plat_print, "%s output:\n", cp_program_name(name));
                    status_program_started(name);
                    mp_code_state_t *smpy = cp_compile_file(name);
                    if (smpy == NULL) {
                        status_program_ended(cp_compile_error);
                    }
                    if (smpy != NULL) {
                        _has_run = true;
                        _vm_ran_program = true;
                        _safemode_py_running = true;
                        start_resumable(smpy);
                        port_mem.state.sub_phase = SUB_BOOT_PY;
                        return RC_YIELD;
                    }
                    set_safe_mode(SAFE_MODE_SAFEMODE_PY_ERROR);
                }
            }
            _boot_pending = false;
            // Each boot starts with CIRCUITPY the USB host's, as on a board: code can
            // read it, and only boot.py's storage.remount("/", readonly=False) lets
            // code write it (common-hal/storage).
            wasm_drive_reset_owner();
            if (get_safe_mode() != SAFE_MODE_NONE) {
                goto boot_done;             // main.c's run_boot_py: no boot.py in safe mode (its USB set-up still)
            }
            boot_output_begin();
            if (mp_import_stat("/boot.py") == MP_IMPORT_STAT_FILE) {
                mp_printf(&mp_plat_print, "boot.py output:\n");   // cooked, as CircuitPython prints it
                mp_code_state_t *boot = cp_compile_file("/boot.py");
                if (boot != NULL) {
                    _has_run = true;
                    _vm_ran_program = true;
                    status_boot_started();
                    start_resumable(boot);
                    port_mem.state.sub_phase = SUB_BOOT_PY;
                    return RC_YIELD;
                }
            }
            boot_output_end();
        }
    boot_done:
        #if CIRCUITPY_WEB_WORKFLOW
        // Once the chip has started and the boot step is done (boot.py or none), as main.c starts the workflows
        // right after run_boot_py: the web workflow, if settings.toml asks for it.  (A chip reset puts the flag back.)
        {
            static bool workflows_started;
            if (!_boot_pending && !workflows_started) {
                workflows_started = true;
                supervisor_workflow_start();
            }
        }
        #endif
        #if WASM_USB_DEVICE
        // The boot step done (boot.py or none): the host enumerates the board now if it hasn't (with no boot.py the
        // program runs in this VM, started before it: usb_hid's devices are on by default).
        wasm_usb_device_boot_done();
        #endif
        _has_run = true;
        _vm_ran_program = true;
        // In safe mode no code runs (main.c's run_code_py), but the hosts' own helper programs ("/." and "/__"),
        // which are the host's, not the board's; CircuitPython's own words for it.
        if (get_safe_mode() != SAFE_MODE_NONE && strncmp(_code_path, "/.", 2) != 0 && strncmp(_code_path, "/__", 3) != 0) {
            // (what main.c prints about it comes as the board waits: cp_announce_end)
            _code_state = NULL;
        } else {
            #if CIRCUITPY_SUPERVISOR
            choose_program();
            // "code.py output:" before the board's program or a next code file (main.c's maybe_run_list), on the
            // console and its screen; not before the hosts' helper programs or a file a test runs in code.py's place.
            if (_board_run && (is_board_program(_code_path) || strcmp(_code_path, _base_path) != 0)
                && mp_import_stat(_code_path) == MP_IMPORT_STAT_FILE) {
                mp_hal_stdout_tx_str(cp_program_name(_code_path));
                serial_write_compressed(MP_ERROR_TEXT(" output:\n"));
            }
            #endif
            if (_code_path[0] != '\0' && mp_import_stat(_code_path) == MP_IMPORT_STAT_FILE) {
                status_program_started(_code_path);
            }
            _code_state = (_code_path[0] != '\0')
                ? cp_compile_file(_code_path)
                : NULL;
            if (_code_state == NULL) {
                status_program_ended(cp_compile_error);     // "2@code.py SyntaxError", as main.c's after pyexec
            }
        }
        #if CIRCUITPY_ALARM
        wasm_alarm_boot(_waking || _woke_reset);
        _woke_reset = false;
        #if CIRCUITPY_ALARM
        shared_alarm_save_wake_alarm(common_hal_alarm_record_wake_alarm());
        #endif
        #endif
        _waking = false;
        _rerun = false;
        if (!_code_state) {
            // No program ran (safe mode; no such file; one that doesn't compile): the board still waits, its status
            // LED cycling as main.c's does: yellow in safe mode, red for a syntax error (pyexec.c: an exception), green
            // for no file.
            if (get_safe_mode() == SAFE_MODE_NONE && _code_path[0] != '\0' && mp_import_stat(_code_path) == MP_IMPORT_STAT_FILE) {
                _status_exception = true;
            }
            status_led_program_ended();
            port_step_go_idle();
            return RC_DONE;
        }
        wasm_vm_set_top(_code_state);   // frames chained to this one may pause
        port_mem.state.sub_phase = SUB_EXECUTE;
        return RC_YIELD;

    case SUB_EXECUTE:
        wasm_fat_watch_remount();       // storage.remount() outside boot.py (port/fat_drive.c)
        // Ctrl-C or a reset ends a paused sleep, input() or light sleep at once, as on a board
        // (it's raised at that call).  It used to wait for the sleep's time or the typed line.
        mp_obj_t interrupt = wasm_vm_interrupt_pause();
        if (interrupt == MP_OBJ_NULL) {
            // If sleeping (WFE abort set a deadline), skip the VM until
            // the deadline passes.  HAL and background callbacks still run.
            if (port_mem.wakeup_ms > 0 &&
                mp_hal_ticks_ms() < port_mem.wakeup_ms) {
                return RC_YIELD;
            }
            port_mem.wakeup_ms = 0;
            // A paused call that waits for something (light sleep) resumes only
            // once it has its result.
            if (!wasm_vm_pause_ready()) {
                return RC_YIELD;
            }
        }
        wasm_sleep_end();                   // a paused time.sleep() is over (sleep checks)

        // Execute compiled bytecode.  Runs inside port_frame's
        // nlr_set_abort boundary.  If the VM aborts (budget expired),
        // code_state->ip/sp were saved by HOOK_LOOP, and next frame
        // we re-enter here to resume via mp_execute_bytecode.
        if (_code_state) {
            // Resume the innermost paused frame if there is one; the
            // stackless VM returns up the chain to _code_state by itself.
            mp_code_state_t *cs = wasm_vm_take_resume();
            if (cs == NULL) {
                cs = _code_state;
            }
            mp_globals_set(cs->fun_bc->context->module.globals);
            mp_vm_return_kind_t kind = mp_execute_bytecode(cs, interrupt);
            if (kind == MP_VM_RETURN_EXCEPTION) {
                // The VM leaves the exception in the top frame's state[0].
                mp_obj_t exc = _code_state->state[0];
                #if CIRCUITPY_SUPERVISOR
                if (mp_obj_get_type(exc) == &mp_type_ReloadException) {
                    // supervisor.reload(): the program's end and its cleanup, as main.c's (atexit, the displays,
                    // the pins: end_of_run), then a fresh VM runs the program again, or the next code file.
                    status_program_ended(exc);
                    _situation = SUPERVISOR_NEXT_CODE_OPT_NEWLY_SET | SUPERVISOR_NEXT_CODE_OPT_STICKY_ON_RELOAD;
                    // (auto-reload's: the board waits out the delay after the last write first, as main.c's loop)
                    _restart = supervisor_get_run_reason() == RUN_REASON_AUTO_RELOAD ? RESTART_AUTO_RELOAD : RESTART_RELOAD;
                    _code_state = NULL;
                    wasm_vm_set_top(NULL);
                    port_mem.state.sub_phase = SUB_CLEANUP;
                    return RC_YIELD;
                }
                // Any other exception is an error for the next code file's rules (pyexec.c: Ctrl-C's
                // KeyboardInterrupt an unhandled exception; SystemExit a forced exit, which goes to the REPL
                // whatever reload_on_error says; a deep sleep can't be skipped).
                _situation = SUPERVISOR_NEXT_CODE_OPT_NEWLY_SET | SUPERVISOR_NEXT_CODE_OPT_STICKY_ON_ERROR;
                if ((_run_options & SUPERVISOR_NEXT_CODE_OPT_RELOAD_ON_ERROR)
                    && !mp_obj_is_subclass_fast(MP_OBJ_FROM_PTR(mp_obj_get_type(exc)), MP_OBJ_FROM_PTR(&mp_type_SystemExit))
                    #if CIRCUITPY_ALARM
                    && mp_obj_get_type(exc) != &mp_type_DeepSleepRequest
                    #endif
                    ) {
                    _restart = RESTART_AT_ONCE;
                }
                #endif
                #if CIRCUITPY_ALARM
                if (mp_obj_get_type(exc) == &mp_type_DeepSleepRequest) {
                    // What it waits for goes to the host in an escape sequence
                    // the console doesn't show (the page's status, MCP's state).
                    // Then, over USB, what CircuitPython prints; on battery the
                    // chip really sleeps and says nothing.
                    status_program_ended(exc);
                    char alarms[160];
                    mp_printf(&mp_plat_print, "\x1b]cpwasm;deep-sleep;%s\x1b\\",
                        wasm_alarm_describe(alarms, sizeof(alarms)));
                    if (wasm_alarm_usb_power()) {
                        mp_printf(&mp_plat_print, "\nPretending to deep sleep until alarm, CTRL-C or file write.\n");
                    }
                    // The VM ends before the sleep, as CircuitPython 11's main.c ends it (cleanup_after_vm: the
                    // files closed, the displays let go, every object's finaliser run).  (So a DigitalInOut in
                    // preserve_dios is deinitialised there, which resets its pin and releases its hold: 11.0.1
                    // does that on a board too, since DigitalInOut has a finaliser.)
                    _code_state = NULL;
                    wasm_vm_set_top(NULL);
                    vm_restart(false);
                    wasm_alarm_enter_deep_sleep();     // pins reset, but for preserve_dios
                    port_mem.state.sub_phase = SUB_DEEP_SLEEP;
                    return RC_YIELD;
                }
                #endif
                #if CIRCUITPY_WATCHDOG
                // (Did the program crash?  An exception other than Ctrl-C or a reload: a watchdog in RESET
                // mode then stays on, as shared-module/watchdog's watchdog_reset() decides on a board.)
                _code_crashed = exc != MP_OBJ_FROM_PTR(&MP_STATE_VM(mp_kbd_exception))
                    && exc != MP_OBJ_FROM_PTR(&MP_STATE_VM(mp_reload_exception));
                #endif
                if (!mp_obj_is_subclass_fast(MP_OBJ_FROM_PTR(mp_obj_get_type(exc)),
                    MP_OBJ_FROM_PTR(&mp_type_SystemExit))) {
                    mp_obj_print_exception(&mp_plat_print, exc);
                    _status_exception = true;   // (pyexec.c: unhandled, Ctrl-C's included; SystemExit isn't)
                }
                status_program_ended(exc);
            }
            #if CIRCUITPY_SUPERVISOR
            else {
                // It ran to its end: a success for the next code file's rules.
                status_program_ended(MP_OBJ_NULL);
                _situation = SUPERVISOR_NEXT_CODE_OPT_NEWLY_SET | SUPERVISOR_NEXT_CODE_OPT_STICKY_ON_SUCCESS;
                if (_run_options & SUPERVISOR_NEXT_CODE_OPT_RELOAD_ON_SUCCESS) {
                    _restart = RESTART_AT_ONCE;
                }
            }
            #endif
            _code_state = NULL;
            wasm_vm_set_top(NULL);
        }
        port_mem.state.sub_phase = SUB_CLEANUP;
        return RC_YIELD;

    case SUB_BOOT_PY: {
        mp_obj_t exc;
        if (!run_resumable(&exc)) {
            return RC_YIELD;
        }
        status_program_ended(exc);
        status_boot_ended();
        if (exc != MP_OBJ_NULL && !mp_obj_is_subclass_fast(MP_OBJ_FROM_PTR(mp_obj_get_type(exc)),
            MP_OBJ_FROM_PTR(&mp_type_SystemExit))) {
            mp_obj_print_exception(&mp_plat_print, exc);
            if (_safemode_py_running) {
                set_safe_mode(SAFE_MODE_SAFEMODE_PY_ERROR);     // main.c: "If safemode.py itself caused an error"
            }
        }
        if (_safemode_py_running) {
            _safemode_py_running = false;
            // It asked for a reset (microcontroller.reset(), its usual way out): done at once, as on a board, which
            // prints nothing more; otherwise on to the start, in safe mode (no boot.py, no code).
            if (_reset_pending) {
                port_step_go_idle();
                return RC_YIELD;
            }
            port_mem.state.sub_phase = SUB_START_MP;
            return RC_YIELD;
        }
        boot_output_end();
        // Then the program, in a fresh VM: SUB_START_MP restarts it (_has_run),
        // except after a wake, when it has just been restarted (so here).
        if (_waking) {
            cleanup_between_runs();
            vm_restart(false);
        }
        port_mem.state.sub_phase = SUB_START_MP;
        return RC_YIELD;
    }

    #if CIRCUITPY_ALARM
    case SUB_DEEP_SLEEP:
        // The chip sleeps; the device models keep running.  Ctrl-C cancels.
        if (MP_STATE_THREAD(mp_pending_exception) != MP_OBJ_NULL) {
            MP_STATE_THREAD(mp_pending_exception) = MP_OBJ_NULL;
            alarm_reset();
            mp_printf(&mp_plat_print, "\nKeyboardInterrupt: deep sleep cancelled\n");
            port_step_go_idle();
            return RC_DONE;
        }
        if (!wasm_alarm_deep_sleep_poll()) {
            return RC_YIELD;
        }
        if (wasm_alarm_usb_power()) {
            mp_printf(&mp_plat_print, "Woken up by alarm.\n");
        }
        if (!wasm_alarm_usb_power()) {
            // On battery the chip resets: its host-visible part here, then the host puts the memory back,
            // keeping RTC memory and the wake by the chip's rule (port/chip_reset.c); boot.py, then code.py.
            chip_reset_teardown();
            wasm_chip_reset_begin(CHIP_RESET_DEEP_SLEEP, 0);
            return RC_YIELD;
        }
        alarm_reset();                  // over USB CircuitPython only pretends to sleep: the same chip goes on
        wasm_alarm_wake_reset();
        #if CIRCUITPY_DISPLAYIO
        vm_restart(!common_hal_supervisor_runtime_display_set_by_user());   // a fresh heap and VM; the board, unless a display is kept
        #else
        vm_restart(true);
        #endif
        _waking = true;
        port_mem.state.sub_phase = SUB_START_MP;
        return RC_YIELD;
    #endif

    case SUB_CLEANUP:
        _code_state = NULL;
        wasm_vm_set_top(NULL);
        #if CIRCUITPY_ATEXIT
        // The functions the program registered with atexit, last first, as CircuitPython's main.c
        // runs them right after pyexec_file (before the displays and pins are reset).
        shared_module_atexit_execute(NULL);
        #endif
        #if CIRCUITPY_ANALOGBUFIO
        extern void wasm_analogbufio_reset(void);   // (a looping BufferedIn stops, as its DMA on a board)
        wasm_analogbufio_reset();
        #endif
        #if WASM_AUDIO_C
        // The program's end stops its audio, as a board's reset_port does (audio_dma_reset).
        extern void wasm_audio_reset(void);
        wasm_audio_reset();
        #endif
        #if CIRCUITPY_WATCHDOG
        // The program's end, as a board's cleanup after code.py (reset_port's watchdog_reset): a watchdog
        // in RESET mode stays on only after a crash.
        wasm_watchdog_after_run(_code_crashed);
        _code_crashed = false;
        #endif
        close_files_first();
        #if CIRCUITPY_DISPLAYIO
        // The displays go back to the terminal, as CircuitPython's cleanup_after_vm puts them
        // (displayio_on_vm_stop): a screen that redraws by itself (a TFT, the generic board's
        // framebuffer) shows the console again, with what the program printed, and the displays the
        // program made are released (unless it chose one as supervisor.runtime.display).  An e-paper
        // display is given the terminal too, and refreshed to it once its time between
        // refreshes has passed (step_idle).  (The VM used to be kept with the program's
        // picture up.)
        displays_vm_stop();
        #if CIRCUITPY_EPAPERDISPLAY
        // (Not after one of the host's own helper programs, whose names start with "/." or
        // "/__": MCP's exec, the board speed's measuring.  They aren't the board's program,
        // and a refresh after them would hold up the program the host runs next.)
        _epaper_refresh_due = strncmp(_code_path, "/.", 2) != 0 && strncmp(_code_path, "/__", 3) != 0;
        #endif
        // The terminal is drawn by the display's next refreshes, which happen in frames: the
        // board is idle from here, and an idle board asks its host for no frames, so ask for
        // them a moment longer (port/main.c).
        wasm_frames_wanted_until_ms = mp_hal_ticks_ms() + 500;
        #endif
        // code.py has ended (or stopped with an error): its pins are reset now,
        // as CircuitPython's cleanup_after_vm resets them before "Code done
        // running." (a lit LED goes off); a kept display's and held pins keep theirs.
        reset_run_pins();
        wasm_fat_watch_remount();       // a short program's remount ends with it
        // As CircuitPython's program end does (filesystem_flush; stop_mp runs the finalisers): the
        // program's other objects that nothing refers to any more are finalised (a collection here,
        // between frames; its files were closed above), and what it wrote is on the drive.
        gc_collect();
        // As CircuitPython's stop_mp: the mounts on the heap (an SD card at /sd) are unmounted, which
        // flushes them; then what the program wrote on the simulated card goes back to the host.
        unmount_heap_mounts();
        filesystem_flush();
        wasm_card_export();
        #if CIRCUITPY_WEB_WORKFLOW
        supervisor_workflow_reset();    // (cleanup_after_vm's last step: the workflows told the VM has ended)
        #endif
        // As a board's serial, whose print waits for USB to take the bytes: all of the program's output is out
        // before it ends.  What the ring couldn't take in the last frame is in the spill (port/serial.c), moved
        // into the ring each frame; until the host has read it, the program hasn't ended (a long final burst was
        // cut short for whoever read the console as the program ended: CircuitPython's bitmapfilter_ironbow).
        if (serial_tx_spill_pending()) {
            port_mem.state.sub_phase = SUB_FLUSH_OUTPUT;
            return RC_YIELD;
        }
        return end_of_run();

    #if CIRCUITPY_SUPERVISOR
    case SUB_AUTORELOAD_WAIT:
        if (!autoreload_ready()) {
            return RC_DONE;             // (waiting, as main.c's loop: nothing to do until the next frame)
        }
        autoreload_reset();             // (a write after this starts another wait)
        return reload_now();
    #endif

    case SUB_FLUSH_OUTPUT:
        serial_tx_flush_pending();
        if (serial_tx_spill_pending()) {
            return RC_YIELD;
        }
        return end_of_run();

    default:
        port_step_go_idle();
        return RC_DONE;
    }
}

#endif // MICROPY_ENABLE_VM_ABORT

// ── step_repl (shared by both options) ──

static uint32_t step_repl(void) {
    if (!_repl_initialized) {
        #if CIRCUITPY_SUPERVISOR && MICROPY_ENABLE_VM_ABORT
        // The board stopped waiting for a key: the next code file kept or dropped by how the last run ended.
        if (_situation_pending) {
            apply_situation(_pending_situation);
            _situation_pending = false;
        }
        #endif
        #if CIRCUITPY_EPAPERDISPLAY
        _epaper_refresh_due = false;    // as on a board, whose wait after the program is over
        #endif
        cleanup_between_runs();
        // The REPL after a program starts with a fresh VM, as on a board (which ends the VM when
        // the program ends and starts another for the REPL): the prompt doesn't see the
        // program's variables, and what it left open is closed.  The REPL then uses the VM, so
        // the next program gets a fresh one too.
        if (_vm_ran_program || vm_ended()) {
            vm_restart(false);
        }
        _has_run = true;
        #if MICROPY_ENABLE_PYSTACK
        // Nothing runs now, so nothing on the Python stack is in use: the frames of a program or
        // a statement that was dropped while paused (a soft reboot) go.
        mp_pystack_init(_vm_pystack, _vm_pystack + _vm_pystack_size);
        #endif
        status_repl_started();
        #if CIRCUITPY_SUPERVISOR
        autoreload_suspend(AUTORELOAD_SUSPEND_REPL);    // (main.c's run_repl: no auto-reload at the prompt)
        #endif
        pyexec_event_repl_init();
        _repl_initialized = true;
    }

    // A statement running (MICROPY_PORT_REPL_EXECUTE): carry it on.  What's
    // typed meanwhile waits in the serial input, for its input() or the
    // next prompt.
    if (_repl_busy) {
        mp_obj_t exc;
        if (!run_resumable(&exc)) {
            return RC_YIELD;
        }
        _repl_busy = false;
        if (exc != MP_OBJ_NULL) {
            const mp_obj_type_t *type = mp_obj_get_type(exc);
            if (mp_obj_is_subclass_fast(MP_OBJ_FROM_PTR(type), MP_OBJ_FROM_PTR(&mp_type_SystemExit))
                #if CIRCUITPY_SUPERVISOR
                || type == &mp_type_ReloadException
                #endif
                ) {
                // sys.exit() or supervisor.reload() at the prompt: a soft reboot, as Ctrl-D.
                _repl_initialized = false;
                port_step_soft_reboot();
                return RC_DONE;
            }
            mp_obj_print_exception(&mp_plat_print, exc);
        }
        pyexec_event_repl_restart();        // the prompt again
        return RC_YIELD;
    }

    while (serial_bytes_available()) {
        #if CIRCUITPY_WEB_WORKFLOW && CIRCUITPY_SUPERVISOR
        bool from_web = websocket_available();     // (serial_read takes the web workflow's keys first)
        #endif
        int c = serial_read();
        pyexec_mode_kind_t mode = pyexec_mode_kind;
        int ret = pyexec_event_repl_process_char(c);
        if (pyexec_mode_kind != mode) {
            status_repl_mode();
        }
        if (ret & PYEXEC_FORCED_EXIT) {
            _repl_initialized = false;
            port_step_soft_reboot();
            #if CIRCUITPY_WEB_WORKFLOW && CIRCUITPY_SUPERVISOR
            if (from_web) {
                // Ctrl-D from the web workflow's serial page: main.c's soft reboot, then the program, by the board
                // itself (the host runs it again after its own Ctrl-D).
                supervisor_set_run_reason(RUN_REASON_REPL_RELOAD);
                return own_rerun();
            }
            #endif
            return RC_DONE;
        }
        if (_repl_busy) {
            return RC_YIELD;                // the statement starts next frame
        }
    }

    return RC_DONE;
}

// ── Main dispatch ──

uint32_t port_step(void) {
    // Ctrl-C is the interrupt character while Python runs, as pyexec makes it for code.py and each REPL statement (-1
    // otherwise, so it's a key): the web workflow's serial page and a USB keyboard compare what they get with it.
    mp_hal_set_interrupt_char(port_python_running() ? CHAR_CTRL_C : -1);
    // The VM first, whatever phase the host has asked for.  cp_exec and cp_start_repl set the
    // phase; when they came before the first frame (a page that starts its program as soon as
    // the board is made, on a slow computer), PHASE_INIT's step never ran, and Python started
    // with no heap: gc_alloc's "allocation outside the VM", which ends in abort().
    if (!(port_mem.vm_flags & VM_FLAG_INITIALIZED)) {
        core_init();
    }
    // A reset waits for the program to have ended (its SystemExit), then happens here.
    if (_reset_pending && port_mem.state.phase != PHASE_CODE) {
        _reset_pending = false;
        chip_reset_teardown();
        wasm_chip_reset_begin(_reset_asked, _reset_asked);   // the host puts the memory back (port/chip_reset.c)
        return RC_YIELD;
    }
    // After a chip reset, power-on as a board's after any reset: boot.py (pending), then the drive's code.py.
    if (_start_after_reset) {
        _start_after_reset = false;
        if (mp_import_stat("/code.py") == MP_IMPORT_STAT_FILE) {
            strcpy(port_input_buf(), "/code.py");
            port_step_start_code();
        }
        return RC_YIELD;
    }
    switch (port_mem.state.phase) {
    case PHASE_INIT:  return step_init();
    case PHASE_IDLE:  return step_idle();
    case PHASE_CODE:  return step_code();
    case PHASE_REPL:  return step_repl();
    default:          return RC_ERROR;
    }
}
