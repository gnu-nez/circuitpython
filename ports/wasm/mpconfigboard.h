/*
 * mpconfigboard.h — the port's defaults for the CIRCUITPY_* switches
 *
 * Both variants (standard and browser) share this file.  A board's own
 * mpconfigboard.h (boards/<board>/, force-included first) and the make
 * files (-D on the compiler's line) come before it, so each default here
 * is under #ifndef where a board or a make file sets the switch.
 */
#pragma once

// Port heap — must be visible to all shared code that calls port_malloc/port_free
// (CircuitPython's own header; the port's functions are in supervisor/port.c)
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
// CIRCUITPY is CircuitPython's own FAT filesystem on a RAM flash
// (port/ram_flash.c); the Makefile turns FAT on.
#ifndef CIRCUITPY_INTERNAL_NVM_SIZE     // (the Makefile gives each chip family's: nvm)
#define CIRCUITPY_INTERNAL_NVM_SIZE (0)
#endif
#ifndef MICROPY_VFS_FAT   // the Makefile sets it (CIRCUITPY is FAT); this is only a default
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
// Both variants have the same common-hal, which talks to the host's device
// models (port/hw_imports.h).  The only difference between the variants is
// whether the display pipeline is included.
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
#ifndef CIRCUITPY_NVM
#define CIRCUITPY_NVM               (0)
#endif
#ifndef CIRCUITPY_WATCHDOG
#define CIRCUITPY_WATCHDOG          (0)
#endif
#ifndef CIRCUITPY_AUDIOBUSIO
#define CIRCUITPY_AUDIOBUSIO        (0)
#endif
#ifndef CIRCUITPY_AUDIOIO
#define CIRCUITPY_AUDIOIO           (0)
#endif
#ifndef CIRCUITPY_AUDIOCORE
#define CIRCUITPY_AUDIOCORE         (0)
#endif
#ifndef CIRCUITPY_AUDIOPWMIO
#define CIRCUITPY_AUDIOPWMIO        (0)
#endif
#ifndef CIRCUITPY_BITBANGIO          // (a default: the browser variant turns it on, as the real full builds have it)
#define CIRCUITPY_BITBANGIO         (0)
#endif
#ifndef CIRCUITPY_BLEIO_HCI
#define CIRCUITPY_BLEIO_HCI         (0)
#endif
#ifndef CIRCUITPY_COUNTIO
#define CIRCUITPY_COUNTIO           (0)
#endif
#ifndef CIRCUITPY_FREQUENCYIO
#define CIRCUITPY_FREQUENCYIO       (0)
#endif
#ifndef CIRCUITPY_I2CTARGET
#define CIRCUITPY_I2CTARGET         (0)
#endif
#ifndef CIRCUITPY_KEYPAD
#define CIRCUITPY_KEYPAD            (0)
#endif
#define CIRCUITPY_PULSEIO           (0)
#ifndef CIRCUITPY_ROTARYIO
#define CIRCUITPY_ROTARYIO          (0)
#endif
#ifndef CIRCUITPY_SDCARDIO
#define CIRCUITPY_SDCARDIO          (0)
#endif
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

// Bus display drivers: off unless a board has one (its mpconfigboard.h)
#ifndef CIRCUITPY_BUSDISPLAY
#define CIRCUITPY_BUSDISPLAY        (0)
#endif
#ifndef CIRCUITPY_FOURWIRE
#define CIRCUITPY_FOURWIRE          (0)
#endif
#ifndef CIRCUITPY_EPAPERDISPLAY
#define CIRCUITPY_EPAPERDISPLAY     (0)
#endif
#ifndef CIRCUITPY_I2CDISPLAYBUS     // (it alone had no #ifndef, so no board could have it)
#define CIRCUITPY_I2CDISPLAYBUS     (0)
#endif
#ifndef CIRCUITPY_PARALLELDISPLAYBUS
#define CIRCUITPY_PARALLELDISPLAYBUS (0)
#endif

// Optional displayio sub-features
#ifndef CIRCUITPY_VECTORIO   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_VECTORIO          (0)
#endif
#ifndef CIRCUITPY_GIFIO          // (a default: the browser variant turns it on, as the real full builds have it)
#define CIRCUITPY_GIFIO             (0)
#endif
#ifndef CIRCUITPY_BITMAPFILTER          // (a default: the browser variant turns it on, as the real full builds have it)
#define CIRCUITPY_BITMAPFILTER      (0)
#endif
#ifndef CIRCUITPY_BITMAPTOOLS   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_BITMAPTOOLS       (0)
#endif
#ifndef CIRCUITPY_LVFONTIO          // (a default: the browser variant turns it on, as the real full builds have it)
#define CIRCUITPY_LVFONTIO          (0)
#endif
#ifndef CIRCUITPY_TILEPALETTEMAPPER          // (a default: the browser variant turns it on, as the real full builds have it)
#define CIRCUITPY_TILEPALETTEMAPPER (0)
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
#ifndef CIRCUITPY_JSON              // as CircuitPython's (circuitpy_mpconfig.mk): in full builds
#define CIRCUITPY_JSON              (CIRCUITPY_FULL_BUILD)
#endif
#ifndef CIRCUITPY_IO              // as CircuitPython's: io with json
#define CIRCUITPY_IO                (CIRCUITPY_JSON)
#endif
#ifndef CIRCUITPY_RE              // as CircuitPython's (circuitpy_mpconfig.mk): in full builds
#define CIRCUITPY_RE                (CIRCUITPY_FULL_BUILD)
#endif

// re's match groups, span/start/end and re.sub: CircuitPython has them wherever it has re
// (py/circuitpy_mpconfig.h ties each to CIRCUITPY_RE), which this port doesn't include, so they
// stayed at MicroPython's defaults (off): a match object had only group(), and adafruit_httpserver's
// routing (match.groups()) failed.  (tools/audit_mpconfig.py missed it: CIRCUITPY_RE is set here,
// in a header, which its reference probe doesn't see.)
#ifndef MICROPY_PY_RE_MATCH_GROUPS
#define MICROPY_PY_RE_MATCH_GROUPS          (CIRCUITPY_RE)
#endif
#ifndef MICROPY_PY_RE_MATCH_SPAN_START_END
#define MICROPY_PY_RE_MATCH_SPAN_START_END  (CIRCUITPY_RE)
#endif
#ifndef MICROPY_PY_RE_SUB
#define MICROPY_PY_RE_SUB                   (CIRCUITPY_RE)
#endif
#define CIRCUITPY_RANDOM            (1)
#ifndef CIRCUITPY_TRACEBACK   // the make files set it (a board can turn it off); this is the default
#define CIRCUITPY_TRACEBACK         (1)
#endif
#define CIRCUITPY_COLLECTIONS       (1)
#ifndef CIRCUITPY_BINASCII              // as CircuitPython's (circuitpy_mpconfig.mk): in full builds
#define CIRCUITPY_BINASCII          (CIRCUITPY_FULL_BUILD)
#endif
#define CIRCUITPY_ERRNO             (1)
#define CIRCUITPY_STRUCT            (1)

// Pure-software modules from FULL_BUILD defaults.
// These need no common-hal — only shared-bindings + shared-module.
#ifndef CIRCUITPY_ATEXIT          // (a default: the browser variant turns it on, as the real full builds have it)
#define CIRCUITPY_ATEXIT            (0)
#endif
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

// storage — CIRCUITPY drive access (mount/getmount/remount)
#ifndef CIRCUITPY_STORAGE   // the make files set it (circuitpy_mpconfig.mk); this is the default
#define CIRCUITPY_STORAGE            (1)
#endif

// zlib requires uzlib library sources — enable later
#ifndef CIRCUITPY_ZLIB          // (a default: the browser variant turns it on, as the real full builds have it)
#define CIRCUITPY_ZLIB              (0)
#endif

// Skip GCC version check (we use clang via wasi-sdk)
#define CIRCUITPY_MIN_GCC_VERSION   (0)

// (CALLBACK_CRITICAL_BEGIN/END, for supervisor/shared/background_callback.c: mpconfigport.h.)
