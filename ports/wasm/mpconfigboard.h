/*
 * mpconfigboard.h — WASI "board" configuration
 *
 * This is the single source of truth for what this CircuitPython port
 * supports. circuitpy_mpconfig.h reads these CIRCUITPY_* flags to
 * enable/disable modules and features. Both variants (standard and
 * browser) share this file.
 *
 * Design principle: enable everything that's pure software. Disable
 * only what requires hardware we can't provide (GPIO, audio, display,
 * BLE, USB, flash block devices).
 */
#pragma once

// Port heap — must be visible to all shared code that calls port_malloc/port_free
#include "supervisor/port_heap.h"

#ifndef MICROPY_HW_BOARD_NAME
#define MICROPY_HW_BOARD_NAME       "WASM-WASI"
#endif
#ifndef MICROPY_HW_MCU_NAME
#define MICROPY_HW_MCU_NAME         "wasm32"
#endif
#ifndef CIRCUITPY_BOARD_ID
#define CIRCUITPY_BOARD_ID          "wasm_wasi"
#endif

// ---- Board definition ----
// Static board table in board_pins.c. Pin categories populated at init
// via hal_init_pin_categories() from the board dict name patterns.
#ifndef CIRCUITPY_MUTABLE_BOARD
#define CIRCUITPY_MUTABLE_BOARD     (1)  /* keep for dict API compat */
#endif

// ---- Filesystem ----
// No flash filesystem — we use VFS POSIX over WASI fd_* syscalls.
// MEMFS (wasi-memfs.js) provides the filesystem; IndexedDB optionally
// persists /CIRCUITPY/ across page reloads.  The supervisor doesn't manage it.
#if WASM_FAT_DRIVE   // a FAT CIRCUITPY on the "internal flash" (port/ram_flash.c)
#define DISABLE_FILESYSTEM          (0)
#else
#define DISABLE_FILESYSTEM          (1)
#define INTERNAL_FLASH_FILESYSTEM   (0)
#endif
#define CIRCUITPY_INTERNAL_NVM_SIZE (0)
#ifndef MICROPY_VFS_FAT   // the make files set it (WASM_FAT_DRIVE=1: a FAT CIRCUITPY); this is the default
#define MICROPY_VFS_FAT             (0)
#endif
#define MICROPY_VFS_LFS1            (0)
#define MICROPY_VFS_LFS2            (0)

// ---- No USB ----
#ifndef CIRCUITPY_USB_DEVICE      // Runtime.c alone sees 1 (see the Makefile)
#define CIRCUITPY_USB_DEVICE        (0)
#endif
#define USB_NUM_ENDPOINT_PAIRS      (0)

// ---- Port serial (port_mem ring buffers) ----
#define CIRCUITPY_PORT_SERIAL       (1)

// ---- Hardware peripherals ----
// Always enabled — both standard and browser variants have the same
// common-hal backed by MEMFS endpoints (/hal/*).  The only difference
// between variants is whether the display pipeline is included.
#ifndef CIRCUITPY_MICROCONTROLLER   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_MICROCONTROLLER   (1)
#endif
#define CIRCUITPY_PROCESSOR_COUNT   (1)
#ifndef CIRCUITPY_DIGITALIO   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_DIGITALIO         (1)
#endif
#ifndef CIRCUITPY_ANALOGIO   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_ANALOGIO          (1)
#endif
#ifndef CIRCUITPY_PWMIO   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_PWMIO             (1)
#endif
#ifndef CIRCUITPY_NEOPIXEL_WRITE   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_NEOPIXEL_WRITE    (1)
#endif
#ifndef CIRCUITPY_BOARD   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_BOARD             (1)
#endif

// ---- Bus I/O ----
#ifndef CIRCUITPY_BUSIO   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_BUSIO             (1)
#endif
#define CIRCUITPY_NVM               (0)
#define CIRCUITPY_WATCHDOG          (0)
#define CIRCUITPY_AUDIOBUSIO        (0)
#define CIRCUITPY_AUDIOIO           (0)
#define CIRCUITPY_AUDIOCORE         (0)
#define CIRCUITPY_AUDIOPWMIO        (0)
#define CIRCUITPY_BITBANGIO         (0)
#define CIRCUITPY_BLEIO_HCI         (0)
#define CIRCUITPY_COUNTIO           (0)
#define CIRCUITPY_FREQUENCYIO       (0)
#define CIRCUITPY_I2CTARGET         (0)
#ifndef CIRCUITPY_KEYPAD
#define CIRCUITPY_KEYPAD            (0)
#endif
#define CIRCUITPY_PULSEIO           (0)
#ifndef CIRCUITPY_ROTARYIO
#define CIRCUITPY_ROTARYIO          (0)
#endif
#define CIRCUITPY_SDCARDIO          (0)
#ifndef CIRCUITPY_TOUCHIO
#define CIRCUITPY_TOUCHIO           (0)
#endif

// ---- Display ----
// C displayio pipeline is browser-only (set in variants/browser/mpconfigvariant.h).
// Defaults here disable the C pipeline; the browser variant overrides them.
#ifndef CIRCUITPY_DISPLAYIO
#define CIRCUITPY_DISPLAYIO         (0)
#endif
#ifndef CIRCUITPY_FRAMEBUFFERIO
#define CIRCUITPY_FRAMEBUFFERIO     (0)
#endif
#ifndef CIRCUITPY_TERMINALIO
#define CIRCUITPY_TERMINALIO        (0)
#endif
#ifndef CIRCUITPY_FONTIO
#define CIRCUITPY_FONTIO            (0)
#endif
#ifndef CIRCUITPY_REPL_LOGO
#define CIRCUITPY_REPL_LOGO         (0)
#endif
#define CIRCUITPY_DISPLAY_LIMIT     (1)

// Display rendering buffer size (bytes per area update)
#ifndef CIRCUITPY_DISPLAY_AREA_BUFFER_SIZE
#define CIRCUITPY_DISPLAY_AREA_BUFFER_SIZE (512)
#endif

// Bus display drivers disabled everywhere (no SPI/I2C/parallel hardware)
#ifndef CIRCUITPY_BUSDISPLAY
#define CIRCUITPY_BUSDISPLAY        (0)
#endif
#ifndef CIRCUITPY_FOURWIRE
#define CIRCUITPY_FOURWIRE          (0)
#endif
#ifndef CIRCUITPY_EPAPERDISPLAY
#define CIRCUITPY_EPAPERDISPLAY     (0)
#endif
#define CIRCUITPY_I2CDISPLAYBUS     (0)
#ifndef CIRCUITPY_PARALLELDISPLAYBUS
#define CIRCUITPY_PARALLELDISPLAYBUS (0)
#endif

// Optional displayio sub-features disabled everywhere
#ifndef CIRCUITPY_VECTORIO   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_VECTORIO          (0)
#endif
#define CIRCUITPY_GIFIO             (0)
#define CIRCUITPY_BITMAPFILTER      (0)
#ifndef CIRCUITPY_BITMAPTOOLS   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_BITMAPTOOLS       (0)
#endif
#define CIRCUITPY_LVFONTIO          (0)
#define CIRCUITPY_TILEPALETTEMAPPER (0)
#ifndef CIRCUITPY_ONDISKBITMAP
#define CIRCUITPY_ONDISKBITMAP      (0)
#endif

// ---- Status bar (displayed on terminal) ----
#ifndef CIRCUITPY_STATUS_BAR   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_STATUS_BAR        (0)
#endif

// ---- Pure software features — enable ----
// CIRCUITPY_FULL_BUILD controls many FULL_BUILD-gated features.
// Set to 1 to enable: re, binascii, json, msgpack, zlib, traceback,
// warnings, errno, getpass, atexit, locale, codeop, builtins_pow3,
// string methods, frozenset, deque, complex, special methods, etc.
#ifndef CIRCUITPY_FULL_BUILD        // a board's own value wins (the CPX: 0)
#define CIRCUITPY_FULL_BUILD        (1)
#endif

// Modules always on in CircuitPython
#define CIRCUITPY_SYS               (1)
#define CIRCUITPY_OS                (1)
#define CIRCUITPY_JSON              (1)
#define CIRCUITPY_RE                (1)
#define CIRCUITPY_RANDOM            (1)
#ifndef CIRCUITPY_TRACEBACK   // the make files set it (a board can turn it off); this is the default
#define CIRCUITPY_TRACEBACK         (1)
#endif
#define CIRCUITPY_COLLECTIONS       (1)
#define CIRCUITPY_BINASCII          (1)
#define CIRCUITPY_ERRNO             (1)
#define CIRCUITPY_STRUCT            (1)

// Pure-software modules from FULL_BUILD defaults.
// These need no common-hal — only shared-bindings + shared-module.
#define CIRCUITPY_ATEXIT            (0) // needs pyexec_exit_handler include fix
#ifndef CIRCUITPY_WARNINGS   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_WARNINGS          (1)
#endif
#ifndef CIRCUITPY_GETPASS   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_GETPASS           (1)
#endif
#ifndef CIRCUITPY_MSGPACK   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_MSGPACK           (1)
#endif
#ifndef CIRCUITPY_AESIO   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_AESIO             (1)
#endif
#ifndef CIRCUITPY_LOCALE   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_LOCALE            (1)
#endif

// pixelbuf — enables adafruit_neopixel and adafruit_dotstar libraries
#ifndef CIRCUITPY_PIXELBUF   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_PIXELBUF          (1)
#endif

// Display utilities — pure shared-module, no common-hal needed
#ifndef CIRCUITPY_VECTORIO
#define CIRCUITPY_VECTORIO          (0)
#endif
#ifndef CIRCUITPY_BITMAPTOOLS
#define CIRCUITPY_BITMAPTOOLS       (0)
#endif

// storage — CIRCUITPY drive access (mount/getmount/remount)
#ifndef CIRCUITPY_STORAGE   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_STORAGE            (1)
#endif

// zlib requires uzlib library sources — enable later
#define CIRCUITPY_ZLIB              (0)

// ---- jsffi (JavaScript FFI via WASM imports) ----
// Off by default — browser variant enables it.
#ifndef MICROPY_PY_JSFFI
#define MICROPY_PY_JSFFI            (0)
#endif

// Skip GCC version check (we use clang via wasi-sdk)
#define CIRCUITPY_MIN_GCC_VERSION   (0)

// ---- WASI critical section (no hardware interrupts) ----
extern void wasi_critical_begin(void);
extern void wasi_critical_end(void);
// (CALLBACK_CRITICAL_BEGIN/END: supervisor/background_callback.c, their only user, defines them.)
