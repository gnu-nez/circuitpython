# ports/wasm Makefile
#
# Both variants (standard + browser) share the same common-hal hardware
# modules.  The only difference is whether the display pipeline is included.
#   standard: CLI REPL, no display, no board.svg
#   browser:  display pipeline (framebufferio + terminalio + Blinka), board UI

# Select the variant to build for:
ifdef VARIANT_DIR
VARIANT ?= $(notdir $(VARIANT_DIR:/=))
else
VARIANT ?= standard
VARIANT_DIR ?= variants/$(VARIANT)
endif

ifeq ($(wildcard $(VARIANT_DIR)/.),)
$(error Invalid VARIANT specified: $(VARIANT_DIR))
endif

# Select the board (boards/<name>/).  The default, wasm_browser, is the
# port's generic board (common-hal/board/board_pins.c, board_display.c).
# A board directory can provide:
#   mpconfigboard.h   force-included first, so it overrides the defaults in
#                     ./mpconfigboard.h (which use #ifndef where overridable)
#   mpconfigboard.mk  extra module flags and sources (SRC_BOARD)
#   pins.c            the board module's pin table (replaces board_pins.c)
#   board.c           board_init(): the board's built-in devices, e.g.
#                     board.DISPLAY (replaces the default board_init)
BOARD ?= wasm_browser
BOARD_DIR = boards/$(BOARD)
ifeq ($(wildcard $(BOARD_DIR)/.),)
$(error Invalid BOARD specified: $(BOARD_DIR))
endif
ifeq ($(BOARD),wasm_browser)
BUILD ?= build-$(VARIANT)
else
BUILD ?= build-$(BOARD)-$(VARIANT)
endif

include ../../py/mkenv.mk
-include mpconfigport.mk

# DEBUGGER=1: the debug build (breakpoints and stepping for the VS Code
# debugger, port/debugger.c).  Its own build folder.
DEBUGGER ?= 0
ifeq ($(DEBUGGER),1)
CFLAGS += -DWASM_DEBUGGER=1
endif

include $(VARIANT_DIR)/mpconfigvariant.mk
-include $(BOARD_DIR)/mpconfigboard.mk
-include $(VARIANT_DIR)/mpconfigvariant_modules.mk   # (the browser variant's full-build modules, after the board's settings)
include usb_device.mk                               # (the USB device classes, any variant: usb_device.mk)
include audio_c.mk                                    # (CircuitPython's own audio, for a board with WASM_AUDIO_C: every variant)
# The board's chip (chips/<chip>/: its pin list and slot count); boards set it
# in mpconfigboard.mk.
WASM_CHIP ?= generic
# The chip's package where it has two: B is the RP2350B's (GPIO30-47 too: chips/rp2350/pins.h).
WASM_CHIP_PACKAGE ?= A
CFLAGS += -DWASM_CHIP_PACKAGE_B=$(if $(filter B,$(WASM_CHIP_PACKAGE)),1,0)
# nvm's size (microcontroller.nvm), as CircuitPython's port for each chip family has it: a flag, so every
# file sees it (shared-bindings/microcontroller offers nvm only when it's above 0).
# The maths library as each chip's real port has it (its mpconfigport.mk): MicroPython's lib/libm where the port sets
# INTERNAL_LIBM = 1 (SAMD, RP2, nRF), the toolchain's own where it doesn't (Espressif: picolibc there, ESP-IDF 6.0's, wasi-libc's here,
# the nearest this build has).  Without it every board used wasi-libc's, which no board does: its single-precision
# functions a last bit or two from lib/libm's (found 2026-11-29: CircuitPython's own synthio tests).
WASM_INTERNAL_LIBM_esp32s2 = 0
WASM_INTERNAL_LIBM := $(or $(WASM_INTERNAL_LIBM_$(WASM_CHIP)),1)
# The MagTag's maths library: picolibc 1.8.8's, as its real firmware links it.  CircuitPython's ESP-IDF defaults to
# picolibc under gcc, and its toolchain packages picolibc 1.8.8, built with no maths options: the traditional,
# fdlibm-derived float code.  Vendored in lib/picolibc-libm (tools/vendor_picolibc_libm.py; MANIFEST.txt), compiled as
# that build compiles picolibc: its own headers and flags, none of CircuitPython's (gcc's __FLOAT_WORD_ORDER__ given, as
# clang lacks it: ieeefp.h takes the byte order from it; a predefined __IEEE_LITTLE_ENDIAN would skip that whole header,
# __OBSOLETE_MATH's defaults too, and so the newer code for sinf, cosf, expf, logf, powf) (so not the single-precision
# constants given to CircuitPython's objects, which picolibc's build doesn't have; port/picolibc/picolibc.h stands for the header its meson generates),
# archived, and linked after every object, so the linker takes from it what the board's linker takes.
WASM_PICOLIBC_LIBM_esp32s2 = 1
WASM_PICOLIBC_LIBM := $(or $(WASM_PICOLIBC_LIBM_$(WASM_CHIP)),0)
PICOLIBC_DIR := lib/picolibc-libm
PICOLIBC_CFLAGS = --target=wasm32-wasip1 -nostdinc -isystem $(shell $(CC) -print-resource-dir)/include -Iport/picolibc \
	-I$(PICOLIBC_DIR)/newlib/libc/include -I$(PICOLIBC_DIR)/newlib/libm/common -D__FLOAT_WORD_ORDER__=__ORDER_LITTLE_ENDIAN__ -O2 -fno-builtin -w
WASM_NVM_SIZE_rp2040 = 4096
WASM_NVM_SIZE_rp2350 = 4096
WASM_NVM_SIZE_samd21g18 = 256
WASM_NVM_SIZE_samd51j20 = 8192
WASM_NVM_SIZE_nrf52840 = 8192
WASM_NVM_SIZE_esp32s2 = 8192
WASM_NVM_SIZE_generic = 8192
CFLAGS += -DCIRCUITPY_INTERNAL_NVM_SIZE=$(or $(WASM_NVM_SIZE_$(WASM_CHIP)),0)
# watchdog's rules (common-hal/watchdog): the chip family's port's (1 RP2, 2 SAMD, 3 ESP32, 4 nRF).
WASM_WDT_FAMILY_rp2040 = 1
WASM_WDT_FAMILY_rp2350 = 1
WASM_WDT_FAMILY_samd21g18 = 2
WASM_WDT_FAMILY_samd51j20 = 2
WASM_WDT_FAMILY_nrf52840 = 4
WASM_WDT_FAMILY_esp32s2 = 3
WASM_WDT_FAMILY_generic = 3
CFLAGS += -DWASM_WDT_FAMILY=$(or $(WASM_WDT_FAMILY_$(WASM_CHIP)),1)
# The displays' refresh buffer, as each chip's port sets it in CircuitPython 11 (py/circuitpy_mpconfig.mk's 512
# elsewhere): 2048 on the ESP32s, the RP2s and the SAMx5x, whose stacks are larger.
WASM_DISPLAY_AREA_BUFFER_esp32s2 = 2048
WASM_DISPLAY_AREA_BUFFER_rp2040 = 2048
WASM_DISPLAY_AREA_BUFFER_rp2350 = 2048
WASM_DISPLAY_AREA_BUFFER_samd51j20 = 2048
CFLAGS += -DCIRCUITPY_DISPLAY_AREA_BUFFER_SIZE=$(or $(WASM_DISPLAY_AREA_BUFFER_$(WASM_CHIP)),512)
ifneq ($(wildcard $(BOARD_DIR)/mpconfigboard.h),)
CFLAGS += -include $(BOARD_DIR)/mpconfigboard.h
QSTR_GLOBAL_DEPENDENCIES += $(BOARD_DIR)/mpconfigboard.h
# (and the port's own shared settings: a setting changed there can change which names the sources use,
# as re's match groups did; without it the names weren't gathered again, and the build failed)
QSTR_GLOBAL_DEPENDENCIES += mpconfigboard.h
endif

FROZEN_MANIFEST ?= variants/manifest.py

PROG ?= circuitpython.wasm

# qstr definitions
QSTR_DEFS += qstrdefsport.h
QSTR_GLOBAL_DEPENDENCIES += $(VARIANT_DIR)/mpconfigvariant.h

# ulab (numpy-like arrays, FFT, linear algebra: extmod/ulab), as
# CircuitPython's full builds have it; a board without it (the CPX's small
# build) sets CIRCUITPY_ULAB = 0.  py.mk adds its sources.
CIRCUITPY_ULAB ?= 1
ifeq ($(CIRCUITPY_ULAB),1)
GIT_SUBMODULES += extmod/ulab
GIT_SUBMODULES += lib/tlsf         # (supervisor/shared/port.c's port heap: the memory model)
ifeq ($(wildcard $(TOP)/extmod/ulab/code/ulab.c)$(filter submodules,$(MAKECMDGOALS)),)
$(error ulab is on but extmod/ulab is empty: run make submodules (with the same VARIANT and BOARD) first)
endif
endif
include $(TOP)/py/py.mk
CFLAGS += $(CFLAGS_MOD)
ifeq ($(CIRCUITPY_ULAB),0)
CFLAGS += -DCIRCUITPY_ULAB=0
endif
include $(TOP)/extmod/extmod.mk

INC += -I.
INC += -I$(TOP)
INC += -I$(BUILD)

# ── wasi-sdk ──
WASI_SDK ?= $(HOME)/.local/bin/wasi-sdk-34.0-x86_64-linux
WASI_SYSROOT = $(WASI_SDK)/share/wasi-sysroot
# Unversioned clang so any wasi-sdk release works (sdk 32 ships clang-22, sdk 34 clang-23).
WASI_CC ?= $(WASI_SDK)/bin/clang
CC  = $(WASI_CC)
LD  = $(WASI_CC)

# compiler settings
CWARN = -Wall
CWARN += -Wextra -Wno-unused-parameter -Wpointer-arith -Wdouble-promotion -Wfloat-conversion -Wno-missing-field-initializers
CWARN += -Wno-incompatible-function-pointer-types
# C11 with GNU extensions, as every CircuitPython port compiles (raspberrypi, nordic, atmel-samd, espressif, unix:
# -std=gnu11): under gnu99, clang (__GNUC__ 4, __STDC_VERSION__ 199901) gets py/misc.h's expression form of
# MP_STATIC_ASSERT, which CircuitPython's file-scope uses can't compile with (shared-module/usb_audio/USBSpeaker.c).
CFLAGS += $(INC) $(CWARN) -std=gnu11 -I$(VARIANT_DIR) $(CFLAGS_EXTRA)
CFLAGS += --target=wasm32-wasip1 --sysroot=$(WASI_SYSROOT)
CFLAGS += -D_WASI_EMULATED_PROCESS_CLOCKS

# CircuitPython module flags
CFLAGS += -DCIRCUITPY_WARNINGS=1
# A board's module set, as CircuitPython builds one: its make file turns a module off
# (CIRCUITPY_KEYPAD = 0, ...), and then the module isn't compiled at all (not importable, not in
# help("modules")), as on the board.  (CircuitPython's asyncio needs traceback.)
CIRCUITPY_GETPASS ?= 1
CIRCUITPY_MSGPACK ?= 1
CIRCUITPY_AESIO ?= 1
CIRCUITPY_ALARM ?= 1
# settings.toml (os.getenv and the supervisor's settings): as CircuitPython, on unless the board's real firmware
# leaves it off (the SAMD21's: the CPX, whose os.getenv raises NotImplementedError).
CIRCUITPY_SETTINGS_TOML ?= 1
CIRCUITPY_SAFEMODE_PY ?= 1      # (py/circuitpy_mpconfig.mk's default; the SAMD port's 0 is for SAMD21 boards with an internal-flash
                                #  filesystem, not the CPX, whose is on SPI flash: safemode.py, supervisor.runtime.safe_mode_reason)
CIRCUITPY_KEYPAD ?= 1
CIRCUITPY_TRACEBACK ?= 1
MICROPY_PY_ASYNCIO ?= $(CIRCUITPY_TRACEBACK)
CFLAGS += -DCIRCUITPY_GETPASS=$(CIRCUITPY_GETPASS)
CFLAGS += -DCIRCUITPY_MSGPACK=$(CIRCUITPY_MSGPACK)
CFLAGS += -DCIRCUITPY_AESIO=$(CIRCUITPY_AESIO)
CFLAGS += -DCIRCUITPY_TRACEBACK=$(CIRCUITPY_TRACEBACK)
ifeq ($(MICROPY_PY_ASYNCIO),0)
CFLAGS += -DMICROPY_PY_ASYNCIO=0
endif
CFLAGS += -DCIRCUITPY_LOCALE=1
CFLAGS += -DCIRCUITPY_PIXELBUF=1
CFLAGS += -DCIRCUITPY_STORAGE=1

# Hardware module flags — always enabled (both variants)
CFLAGS += \
	-DCIRCUITPY_DIGITALIO=1 \
	-DCIRCUITPY_ANALOGIO=1 \
	-DCIRCUITPY_PWMIO=1 \
	-DCIRCUITPY_NEOPIXEL_WRITE=1 \
	-DCIRCUITPY_MICROCONTROLLER=1 \
	-DCIRCUITPY_BOARD=1 \
	-DCIRCUITPY_BUSIO=1 \
	-DCIRCUITPY_BUSIO_I2C=1 \
	-DCIRCUITPY_BUSIO_SPI=1 \
	-DCIRCUITPY_BUSIO_UART=1 \
	-DCIRCUITPY_RAINBOWIO=1 \
	-DCIRCUITPY_TOUCHIO=1 \
	-DCIRCUITPY_TOUCHIO_USE_NATIVE=0 \
	-DWASM_CHIP_PINS='"chips/$(WASM_CHIP)/pins.h"' \
	-DWASM_CHIP_H='"chips/$(WASM_CHIP)/chip.h"' \
	-DCIRCUITPY_ALARM=$(CIRCUITPY_ALARM) \
	-DCIRCUITPY_KEYPAD=$(CIRCUITPY_KEYPAD) \
	-DCIRCUITPY_FUTURE=1 \
	-DCIRCUITPY_SUPERVISOR=1 \
	-DCIRCUITPY_RTC=1 \
	-DCIRCUITPY_SETTINGS_TOML=$(CIRCUITPY_SETTINGS_TOML) \
	-DCIRCUITPY_SAFEMODE_PY=$(CIRCUITPY_SAFEMODE_PY) \
	-DCIRCUITPY_ALL_MEMORY_DMA_CAPABLE=$(if $(filter-out 0,$(WASM_RP2_PSRAM_SIZE)),0,1) \
	-DCIRCUITPY_KEYPAD_KEYS=$(CIRCUITPY_KEYPAD) \
	-DCIRCUITPY_KEYPAD_KEYMATRIX=$(CIRCUITPY_KEYPAD) \
	-DCIRCUITPY_KEYPAD_SHIFTREGISTERKEYS=$(CIRCUITPY_KEYPAD) \
	-DCIRCUITPY_ALARM_TOUCH=$(CIRCUITPY_ALARM_TOUCH) \
	-DCIRCUITPY_ALARM_PRESERVE_DIOS=$(CIRCUITPY_ALARM_PRESERVE_DIOS) \
	-DCIRCUITPY_INTERNAL_MEMORY=$(CIRCUITPY_INTERNAL_MEMORY) \
	-DWASM_INTERNAL_RAM_FREE=$(WASM_INTERNAL_RAM_FREE)

CIRCUITPY_BUSIO = 1

# alarm.touch.TouchAlarm: only where the chip has touch alarms (the ESP32-S2's
# MagTag sets CIRCUITPY_ALARM_TOUCH = 1), on the pins in WASM_ALARM_TOUCH_PINS.
CIRCUITPY_ALARM_TOUCH ?= 0
# preserve_dios in exit_and_deep_sleep_until_alarms(): Espressif only, as in CircuitPython.
CIRCUITPY_ALARM_PRESERVE_DIOS ?= 0
ifeq ($(CIRCUITPY_ALARM_TOUCH),1)
SRC_C += common-hal/alarm/touch/TouchAlarm.c shared-bindings/alarm/touch/TouchAlarm.c
endif
# microcontroller.internal_memory (CIRCUITPY_INTERNAL_MEMORY): on the boards whose real firmware has it (the
# ESP32-S2's and the RP2350's), with the internal RAM that firmware leaves free where the heap is in PSRAM
# (WASM_INTERNAL_RAM_FREE, bytes; 0 where the heap is in internal RAM: gccollect.c).
CIRCUITPY_INTERNAL_MEMORY ?= 0
WASM_INTERNAL_RAM_FREE ?= 0
# An RP2350 board's PSRAM, bytes (0: none): the port heap's second pool (port/rp2_psram_heap.c), where the heap grows, and
# then only internal RAM is DMA-capable (CIRCUITPY_ALL_MEMORY_DMA_CAPABLE 0), as ports/raspberrypi has it.
WASM_RP2_PSRAM_SIZE ?= 0
ifneq ($(WASM_RP2_PSRAM_SIZE),0)
CFLAGS += -DWASM_RP2_PSRAM_SIZE=$(WASM_RP2_PSRAM_SIZE)
SRC_C += port/rp2_psram_heap.c
endif

$(BUILD)/shared-module/msgpack/__init__.o: CFLAGS += -include supervisor/msgpack_fixup.h

# WASM exception handling for NLR
CFLAGS += -mllvm -wasm-enable-sjlj
CFLAGS += -fwasm-exceptions

# Debugging/Optimization
ifdef DEBUG
COPT ?= -Og
else
COPT ?= -Os
COPT += -DNDEBUG
endif

CFLAGS += $(COPT)

STRIP =
SIZE = true

# Linker
# Reactor model: no _start, JS calls chassis_init + chassis_frame.
# _initialize is called automatically by WASI runtimes on instantiation.
LDFLAGS += --target=wasm32-wasip1 --sysroot=$(WASI_SYSROOT)
LDFLAGS += -mexec-model=reactor
LDFLAGS += -fwasm-exceptions       # (-mllvm -wasm-enable-sjlj is for compiling: CFLAGS)
LDFLAGS += -lsetjmp -lwasi-emulated-process-clocks
# (8 MB: the board's pool is static memory now, the memory model; a 2 MB pool and the rest need about 5.  A board whose
# flash image is bigger sets more: the Fruit Jam's 15 MB.)
WASM_INITIAL_MEMORY ?= 8388608
LDFLAGS += -Wl,--initial-memory=$(WASM_INITIAL_MEMORY)
LDFLAGS += -Wl,-z,stack-size=524288
LDFLAGS += -Wl,--export=malloc -Wl,--export=free
LDFLAGS += $(LDFLAGS_MOD) $(LDFLAGS_EXTRA)

ifeq ($(MICROPY_USE_READLINE),1)
INC += -I$(TOP)/shared/readline
CFLAGS += -DMICROPY_USE_READLINE=1
SHARED_SRC_C_EXTRA += readline/readline.c
endif

# ── Source files ──
# Port layer
SRC_C += \
	shared/runtime/sys_stdio_mphal.c \
	port/main.c \
	port/ffi_exports.c \
	port/port_memory.c \
	port/budget.c \
	port/serial.c \
	port/port_serial.c \
	port/hal.c \
	port/vm_abort.c \
	port/port_step.c \
	port/wasi_mphal.c \
	supervisor/port.c \
	supervisor/shared/port.c \
	supervisor/stubs.c \
	supervisor/compile.c \
	supervisor/shared/serial.c \
	supervisor/shared/safe_mode.c \
	supervisor/shared/status_leds.c \
	port/status_led.c \
	supervisor/shared/lock.c \
	supervisor/micropython.c \
	supervisor/shared/background_callback.c \
	supervisor/tick.c \
	gccollect.c \
	mpthreadport.c \
	shared-bindings/os/__init__.c \
	shared-module/os/__init__.c \
	shared-bindings/struct/__init__.c \
	shared-module/struct/__init__.c \
	shared-bindings/math/__init__.c \
	shared-bindings/random/__init__.c \
	shared-module/random/__init__.c \
	supervisor/shared/translate/translate.c \
	$(SRC_MOD) \
	$(wildcard $(VARIANT_DIR)/*.c)

# CircuitPython time module
SRC_C += \
	shared-bindings/time/__init__.c \
	shared-module/time/__init__.c

# Pure-software CircuitPython modules
SRC_C += \
	shared-bindings/warnings/__init__.c \
	shared-module/warnings/__init__.c \
	shared-bindings/locale/__init__.c \
	shared-bindings/adafruit_pixelbuf/__init__.c \
	shared-bindings/adafruit_pixelbuf/PixelBuf.c \
	shared-module/adafruit_pixelbuf/__init__.c \
	shared-module/adafruit_pixelbuf/PixelBuf.c \
	shared-bindings/storage/__init__.c \
	shared-bindings/rainbowio/__init__.c \
	shared-module/rainbowio/__init__.c \
	shared-bindings/touchio/__init__.c \
	shared-bindings/touchio/TouchIn.c \
	shared-module/touchio/TouchIn.c

# The modules a board can turn off (its make file: CIRCUITPY_KEYPAD = 0, ...).
ifneq ($(CIRCUITPY_GETPASS),0)
SRC_C += shared-bindings/getpass/__init__.c shared-module/getpass/__init__.c
endif
ifneq ($(CIRCUITPY_AESIO),0)
SRC_C += shared-bindings/aesio/__init__.c shared-bindings/aesio/aes.c shared-module/aesio/__init__.c shared-module/aesio/aes.c
endif
ifneq ($(CIRCUITPY_MSGPACK),0)
SRC_C += shared-bindings/msgpack/__init__.c shared-bindings/msgpack/ExtType.c shared-module/msgpack/__init__.c
endif
ifneq ($(CIRCUITPY_ALARM),0)
SRC_C += common-hal/alarm/__init__.c common-hal/alarm/SleepMemory.c common-hal/alarm/pin/PinAlarm.c common-hal/alarm/time/TimeAlarm.c shared-bindings/alarm/__init__.c shared-bindings/alarm/SleepMemory.c shared-bindings/alarm/pin/PinAlarm.c shared-bindings/alarm/time/TimeAlarm.c
endif
ifneq ($(CIRCUITPY_TRACEBACK),0)
SRC_C += shared-bindings/traceback/__init__.c shared-module/traceback/__init__.c
endif
ifneq ($(CIRCUITPY_KEYPAD),0)
SRC_C += shared-bindings/keypad/__init__.c shared-bindings/keypad/Event.c shared-bindings/keypad/EventQueue.c shared-bindings/keypad/Keys.c shared-bindings/keypad/KeyMatrix.c shared-bindings/keypad/ShiftRegisterKeys.c shared-module/keypad/__init__.c shared-module/keypad/Event.c shared-module/keypad/EventQueue.c shared-module/keypad/Keys.c shared-module/keypad/KeyMatrix.c shared-module/keypad/ShiftRegisterKeys.c
endif

# CIRCUITPY as on a board: a FAT filesystem made and mounted by CircuitPython's own code
# (supervisor/shared/filesystem.c, flash.c, lib/oofatfs, extmod/vfs_fat*, shared-module/storage) on
# the port's "internal flash", a RAM image (port/ram_flash.c); the host's folder is copied in at
# power-on (port/fat_seed.c), the host reaches the drive through it after that.
MICROPY_VFS_FAT = 1
CFLAGS += -DMICROPY_VFS_FAT=1 -DINTERNAL_FLASH_FILESYSTEM=1

# ── Common-HAL hardware modules (both variants) ──
SRC_C += \
	common-hal/digitalio/DigitalInOut.c \
	common-hal/analogio/AnalogIn.c \
	common-hal/analogio/AnalogOut.c \
	common-hal/pwmio/PWMOut.c \
	common-hal/neopixel_write/__init__.c \
	common-hal/microcontroller/__init__.c \
	common-hal/microcontroller/Pin.c \
	common-hal/microcontroller/Processor.c \
	common-hal/board/__init__.c \
	$(if $(wildcard $(BOARD_DIR)/pins.c),$(BOARD_DIR)/pins.c,common-hal/board/board_pins.c) \
	$(wildcard $(BOARD_DIR)/board.c) \
	$(SRC_BOARD) \
	shared-bindings/__future__/__init__.c \
	shared-bindings/rtc/__init__.c \
	supervisor/shared/settings.c \
	port/simnet.c \
	port/simaudio.c \
	port/simpulse.c \
	port/simpio.c \
	port/simhost.c \
	port/debugger.c \
	shared-bindings/rtc/RTC.c \
	common-hal/rtc/RTC.c \
	shared-bindings/supervisor/__init__.c \
	shared-module/supervisor/__init__.c \
	shared-module/supervisor/StatusBar.c \
	shared-bindings/supervisor/RunReason.c \
	shared-bindings/supervisor/Runtime.c \
	shared-bindings/supervisor/SafeModeReason.c \
	shared-bindings/supervisor/StatusBar.c \
	common-hal/busio/I2C.c \
	common-hal/busio/SPI.c \
	common-hal/busio/UART.c \
	common-hal/os/__init__.c \
	shared/runtime/context_manager_helpers.c \
	shared/runtime/buffer_helper.c \
	shared-bindings/util.c

# ── Shared-bindings for hardware modules (both variants) ──
SRC_C += \
	shared-bindings/digitalio/__init__.c \
	shared-bindings/digitalio/DigitalInOut.c \
	shared-bindings/digitalio/DigitalInOutProtocol.c \
	shared-bindings/digitalio/Direction.c \
	shared-bindings/digitalio/DriveMode.c \
	shared-bindings/digitalio/Pull.c \
	shared-bindings/analogio/__init__.c \
	shared-bindings/analogio/AnalogIn.c \
	shared-bindings/analogio/AnalogOut.c \
	shared-bindings/pwmio/__init__.c \
	shared-bindings/pwmio/PWMOut.c \
	shared-bindings/busio/__init__.c \
	shared-bindings/busio/I2C.c \
	shared-bindings/busio/SPI.c \
	shared-bindings/busio/UART.c \
	shared-bindings/microcontroller/__init__.c \
	shared-bindings/microcontroller/Pin.c \
	shared-bindings/microcontroller/Processor.c \
	shared-bindings/microcontroller/ResetReason.c \
	shared-bindings/microcontroller/RunMode.c \
	shared-bindings/board/__init__.c \
	shared-bindings/neopixel_write/__init__.c \
	shared-module/board/__init__.c

$(BUILD)/supervisor/shared/translate/translate.o: $(HEADER_BUILD)/qstrdefs.generated.h $(HEADER_BUILD)/compressed_translations.generated.h

SHARED_SRC_C += $(addprefix shared/,\
	runtime/gchelper_generic.c \
	runtime/pyexec.c \
	timeutils/timeutils.c \
	$(SHARED_SRC_C_EXTRA) \
	)

SRC_CXX += \

# ── Flags and sources stamp ──
# The qstr list, the frozen modules and the objects depend on the compiler
# flags and on which sources are built (a module turned on or off), which
# make doesn't track by itself: so turning a module on used to need a clean
# rebuild (stale qstrs).  When they differ from the last
# build's, the generated headers and frozen modules are removed before make
# looks at anything (this runs as the Makefile is read), so they're made
# again from the new set, and every object is rebuilt.  A build folder from
# before the stamp (generated headers but no stamp) is treated as changed.
CONFIG_STAMP = $(BUILD)/config.stamp
# (And the settings headers' contents: a setting changed there can take a module away, and MicroPython's
# generator keeps a source file's old module registration when its new one is empty, so the module table
# kept MicroPython's zlib after it was turned off; a clean rebuild on any such change can't go stale.)
CONFIG_HEADERS = mpconfigport.h mpconfigboard.h variants/mpconfigvariant_common.h $(wildcard $(BOARD_DIR)/mpconfigboard.h $(VARIANT_DIR)/mpconfigvariant.h)
# The flags given to objects one by one (not in CFLAGS, so named here for the stamp): floating point as a
# board's gcc compiles it: the single-precision constants a board's gcc gives (-fsingle-precision-constant), at the end of this file.  A change to them makes every object again, as CFLAGS's do (the stamp
# covered CFLAGS only, so the single-precision constants' per-object flag left 453's objects in place: found 2026-11-28 before a verification).
# And clang turns powf with a literal 2 into exp2f (gcc on a board keeps powf: found by the link audit, 2026-11-29),
# which took synthio's and audiodelays' pitch to wasi-libc's exp2f rather than lib/libm's powf: -fno-builtin-powf.
BOARD_FLOAT_FLAGS := -cl-single-precision-constant -fno-builtin-powf
CONFIG_TEXT = $(CFLAGS) | $(BOARD_FLOAT_FLAGS) | $(sort $(SRC_C) $(SHARED_SRC_C) $(SRC_MOD)) | $(FROZEN_MANIFEST) | $(shell cat $(CONFIG_HEADERS) 2>/dev/null | cksum)
# (Not in a dry run, make -n: tools/audit_mpconfig.py's would have cleared a build's generated headers.)
ifeq ($(filter clean submodules print-%,$(MAKECMDGOALS))$(findstring n,$(firstword -$(MAKEFLAGS))),)
# (picolibc's flags too, where it's built: changing them makes its objects again, as CFLAGS's do for the rest.)
ifeq ($(WASM_PICOLIBC_LIBM),1)
CONFIG_TEXT += | picolibc: $(PICOLIBC_CFLAGS)
endif
# (Protomatter's core.o flags too, where rgbmatrix is built: a per-object flag the stamp wouldn't otherwise see, 456's
# lesson; and core.o depends on the stamp file below, as picolibc's objects do.)
ifneq ($(PROTOMATTER_CFLAGS),)
CONFIG_TEXT += | protomatter: $(PROTOMATTER_CFLAGS)
endif
# The USB drive (storage.disable_usb_drive() and its state, simulated safe mode's USB checks): CircuitPython's
# shared-module/storage/__init__.c and its binding (which otherwise raises at once) compiled with CIRCUITPY_USB_DEVICE and CIRCUITPY_USB_MSC, as a board's, for that one
# file (the simulator has no device stack; its "tusb.h" TinyUSB's own, for tud_connected, which port/usb_device_sim.c
# answers from its enumeration); in the stamp.
ifeq ($(WASM_USB_DEVICE_SIM),1)            # (only with the simulated USB device, TinyUSB on the path: usb_device.mk; a build
                                          #  without, as a board without USB, keeps CircuitPython's no-USB storage)
STORAGE_USB_CFLAGS = -UCIRCUITPY_USB_DEVICE -DCIRCUITPY_USB_DEVICE=1 -DCIRCUITPY_USB_MSC=1 -DCIRCUITPY_USB_MSC_ENABLED_DEFAULT=1
CONFIG_TEXT += | storage-usb (shared-module and shared-bindings storage/__init__.o): $(STORAGE_USB_CFLAGS)
endif
CONFIG_CHANGED := $(shell mkdir -p $(BUILD); printf '%s\n' '$(subst ','"'"',$(CONFIG_TEXT))' > $(CONFIG_STAMP).new; \
    if cmp -s $(CONFIG_STAMP).new $(CONFIG_STAMP); then rm -f $(CONFIG_STAMP).new; \
    else if [ -e $(CONFIG_STAMP) ] || [ -d $(BUILD)/genhdr ]; then rm -rf $(BUILD)/genhdr $(BUILD)/frozen_content.c $(BUILD)/frozen_mpy; echo yes; fi; mv -f $(CONFIG_STAMP).new $(CONFIG_STAMP); fi)
ifeq ($(CONFIG_CHANGED),yes)
$(info CONFIG changed since the last build: the generated headers, the frozen modules and every object are made again)
endif
endif
QSTR_GLOBAL_DEPENDENCIES += $(CONFIG_STAMP)

# The FAT drive (see above): the port's pieces, and CircuitPython's filesystem code.
SRC_C += port/ram_flash.c port/fat_seed.c port/fat_drive.c port/sim_card.c port/file_reader.c
SRC_C += port/chip_reset.c     # a chip reset: the memory back to its power-on image
SHARED_SRC_C += lib/oofatfs/ff.c lib/oofatfs/ffunicode.c supervisor/shared/fatfs.c   # (extmod/vfs_fat*.c are always in, through extmod.mk)
SHARED_SRC_C += supervisor/shared/flash.c supervisor/shared/filesystem.c shared-module/storage/__init__.c
# MicroPython's maths library, as py/circuitpy_defns.mk's SRC_LIBM compiles it for a port with INTERNAL_LIBM = 1 (that
# file isn't included here; this list is its copy, to keep in step).  Its objects take the place of wasi-libc's
# functions of the same names (an object before an archive), and get the single-precision constants as on a board.
ifeq ($(WASM_INTERNAL_LIBM),1)
SRC_LIBM = $(addprefix lib/,libm/math.c libm/roundf.c libm/fabsf.c libm/fmodf.c libm/nearbyintf.c libm/ef_sqrt.c \
	libm/kf_rem_pio2.c libm/kf_sin.c libm/kf_cos.c libm/kf_tan.c libm/ef_rem_pio2.c libm/sf_sin.c libm/sf_cos.c \
	libm/sf_tan.c libm/sf_frexp.c libm/sf_modf.c libm/sf_ldexp.c libm/asinfacosf.c libm/atanf.c libm/atan2f.c)
ifeq ($(CIRCUITPY_ULAB),1)
SRC_LIBM += $(addprefix lib/,libm/acoshf.c libm/asinhf.c libm/atanhf.c libm/erf_lgamma.c libm/log1pf.c libm/sf_erf.c \
	libm/wf_lgamma.c libm/wf_tgamma.c)
endif
SRC_C_NO_QSTR += $(SRC_LIBM)
# (What lib/libm needs from the port: CIRCUITPY_FULL_BUILD as the board has it, and newlib's three internal integer
# names, lib/libm having been written for newlib's headers: port/libm_config.h.)
$(patsubst %.c,$(BUILD)/%.o,$(SRC_LIBM)): CFLAGS += -Wno-missing-prototypes -include port/libm_config.h
endif

# picolibc's maths, for a chip whose port links it (above): its objects into an archive, which the link takes after
# every object (LDFLAGS follows the objects in py/mkrules.mk's link): an archive before them would give nothing, and
# wasi-libc's functions would be taken instead, silently.
ifeq ($(WASM_PICOLIBC_LIBM),1)
# (Exactly the sources picolibc's build compiles, SOURCES.txt: some .c files there are only #included, the newer code
# among them, which compiled alone would define expf, cosf and others a second time, the archive then holding both.)
PICOLIBC_SRC := $(addprefix $(PICOLIBC_DIR)/,$(shell cat $(PICOLIBC_DIR)/SOURCES.txt))
PICOLIBC_A := $(BUILD)/libpicolibc-libm.a
# (Its objects depend on the settings stamp, which changes only when the settings do, picolibc's flags among them:
# the stamp's cleaning makes CircuitPython's objects again through the generated headers they depend on, which these
# don't, so without it they'd keep the old flags (found 2026-11-29: sf_sin.o kept the newer code after the flags
# changed, as 456 found for the single-precision constants' flag).  And -MD, for the headers they include, port/picolibc/picolibc.h among them.)
$(BUILD)/$(PICOLIBC_DIR)/%.o: $(PICOLIBC_DIR)/%.c $(CONFIG_STAMP)
	$(ECHO) "CC $<"
	$(Q)mkdir -p $(dir $@)
	$(Q)$(CC) $(PICOLIBC_CFLAGS) -MD -c -o $@ $<
-include $(patsubst %.c,$(BUILD)/%.d,$(PICOLIBC_SRC))
$(PICOLIBC_A): $(patsubst %.c,$(BUILD)/%.o,$(PICOLIBC_SRC))
	$(ECHO) "AR $@"
	$(Q)rm -f $@
	$(Q)$(WASI_SDK)/bin/llvm-ar rcs $@ $^
$(BUILD)/$(PROG): $(PICOLIBC_A)
LDFLAGS += $(PICOLIBC_A)
endif
ifneq ($(PROTOMATTER_CFLAGS),)
$(BUILD)/lib/protomatter/src/core.o: $(CONFIG_STAMP)
endif
ifneq ($(STORAGE_USB_CFLAGS),)
$(BUILD)/shared-module/storage/__init__.o $(BUILD)/shared-bindings/storage/__init__.o: CFLAGS += $(STORAGE_USB_CFLAGS)
$(BUILD)/shared-module/storage/__init__.o $(BUILD)/shared-bindings/storage/__init__.o: $(CONFIG_STAMP)
endif

# TLSF, the port heap's allocator (supervisor/shared/port.c), as CircuitPython's supervisor/supervisor.mk adds it.
SRC_C_NO_QSTR += lib/tlsf/tlsf.c

OBJ = $(PY_O)
OBJ += $(addprefix $(BUILD)/, $(SRC_C:.c=.o))
OBJ += $(addprefix $(BUILD)/, $(SRC_CXX:.cpp=.o))
OBJ += $(addprefix $(BUILD)/, $(SHARED_SRC_C:.c=.o))
# (Sources compiled and linked but not scanned for QSTRs: plain C libraries with none, which need per-file flags the
# QSTR step's preprocessing doesn't apply, such as Protomatter's core.c with the simulator's architecture layer.)
OBJ += $(addprefix $(BUILD)/, $(SRC_C_NO_QSTR:.c=.o))
$(OBJ): $(CONFIG_STAMP)

SRC_QSTR += $(SRC_C) $(SRC_CXX) $(SHARED_SRC_C)

# A board with sdcardio (its manifest freezes the stand-in, modules/sdcard_sim, as the fidelity gate keeps it where the
# real firmware has CircuitPython's): a fresh CIRCUITPY gets /sd, as filesystem_init makes it with sdcardio built.
WASM_HAS_SDCARDIO := $(if $(and $(FROZEN_MANIFEST),$(shell grep -l sdcard_sim $(FROZEN_MANIFEST) 2>/dev/null)),1,0)
CFLAGS += -DWASM_HAS_SDCARDIO=$(WASM_HAS_SDCARDIO)
# A generated file left empty by an interrupted build is newer than its inputs, so make would trust it and the build
# would fail later (translate.c without mchar_t, 440; makemoduledefs.py's assert mod_defs from an empty
# moduledefs.collected, 445).  CircuitPython's .DELETE_ON_ERROR covers a recipe that fails or is interrupted, not a
# process killed outright; most of these files come from a shell redirect, which creates them before their generator
# runs.  The headers (*.h) and the collected lists (*.collected) are never empty when complete; when one is, the
# per-source pieces it came from can't be trusted either, so genhdr is removed and made again from the sources (as a
# change of settings already does, CONFIG_STAMP).  The stamps (*.split, qstr.i.last) are empty by design.
# (And an empty folder there: the split outputs, qstr/, module/, root_pointer/, are made before they're filled, so a
# build stopped between leaves them empty; the next one collected nothing from them, an empty moduledefs.collected and
# makemoduledefs.py's assertion: the verification at 460, after a restart.  In a whole build each holds 93 files or more.)
EMPTY_GENHDR := $(shell find $(BUILD)/genhdr -mindepth 1 -maxdepth 1 \( \( -type f \( -name '*.h' -o -name '*.collected' \) \) -o -type d \) -empty 2>/dev/null)
ifneq ($(EMPTY_GENHDR),)
$(info Removing $(BUILD)/genhdr: an interrupted build left empty $(notdir $(EMPTY_GENHDR)))
$(shell rm -rf $(BUILD)/genhdr)
endif

ifneq ($(FROZEN_MANIFEST),)
# tools/makemanifest.py regenerates frozen_content.c only when a frozen file is newer than it, so a module removed
# from a manifest (or from one it includes) stayed frozen in an incremental build.  A stamp of the manifests'
# contents (the board's, the variants', the base: every one a board's can include) removes the frozen content when
# any changes, so makemanifest makes it again.
FROZEN_MANIFEST_FILES := $(sort $(wildcard $(FROZEN_MANIFEST) $(BOARD_DIR)/manifest*.py variants/manifest*.py variants/*/manifest*.py))
FROZEN_MANIFEST_HASH := $(shell cat $(FROZEN_MANIFEST_FILES) | md5sum | cut -c1-32)
ifneq ($(FROZEN_MANIFEST_HASH),$(shell cat $(BUILD)/frozen_manifest.stamp 2>/dev/null))
$(shell mkdir -p $(BUILD) && rm -rf $(BUILD)/frozen_content.c $(BUILD)/frozen_content.o $(BUILD)/frozen_mpy && echo $(FROZEN_MANIFEST_HASH) > $(BUILD)/frozen_manifest.stamp)
endif
CFLAGS += -DMICROPY_QSTR_EXTRA_POOL=mp_qstr_frozen_const_pool
CFLAGS += -DMICROPY_MODULE_FROZEN_MPY
CFLAGS += -DMPZ_DIG_SIZE=16
CFLAGS += -DMICROPY_MODULE_FROZEN_STR
endif

CXXFLAGS += $(filter-out -Wmissing-prototypes -Wold-style-definition -std=gnu11,$(CFLAGS) $(CXXFLAGS_MOD))

include $(TOP)/py/mkrules.mk

# ── Build directory rules for subdirectories ──
$(BUILD)/port/%.o: port/%.c | $(BUILD)/port
	$(call compile_c)

$(BUILD)/port:
	mkdir -p $(BUILD)/port


$(BUILD)/supervisor/%.o: supervisor/%.c | $(BUILD)/supervisor
	$(call compile_c)

$(BUILD)/supervisor:
	mkdir -p $(BUILD)/supervisor

.PHONY: test test-all

NODE ?= $(shell which node)

# ── wasm-opt ──
#
# The GC no longer needs binaryen's --spill-pointers (which made pointers in
# WebAssembly locals visible to its scan, at a third to nearly half of the speed):
# collections run only at safe points, where no C code holds objects in its
# locals (gccollect.c).  wasm-opt now just optimizes (-O2: smaller, and a
# little faster); WASM_OPT=none skips it.
#
# SPILL_POINTERS=1 makes the other build: optimized as the usual one, then
# --spill-pointers (in that order: the pointers are spilled in the optimized
# code, and nothing is run after), and a collector that runs wherever it is
# asked and scans the whole C stack (WASM_GC_COLLECT_ANYWHERE, gccollect.c).
# It collects inside a long call that runs Python from C (a generator under
# sum(), sorted() with a key function), where the usual build can't and its
# heap grows to its limit (review finding R23).  What it costs (the standard
# variant, 2026-11-16): the file is 900 KB for the usual 584 KB; bytecode
# takes 1.5 to 1.9 times as long (sim_tests/bench.py), a program that spends
# its time in C calls about 1.3 times; and far longer while the heap is nearly
# full of live objects (a collection every few allocations).  Give it a build
# folder of its own (BUILD=...).
WASM_OPT ?= $(shell command -v wasm-opt 2>/dev/null)
# GC_STRESS=1: a test build, not for fidelity (the GC stress build): a collection after every GC_STRESS_BYTES
# allocated, anywhere (so SPILL_POINTERS=1: the usual build only asks, and collects at the next safe point), to find C code
# holding a pointer the collector doesn't see.  Give it a build folder of its own (BUILD=...).
# CALL_HOOK_OFF=1: a benchmark build only (to measure the call hook's cost): MICROPY_VM_HOOK_CALL empty, so a
# program can't pause inside a call.  Give it a build folder of its own (BUILD=...).
CALL_HOOK_OFF ?= 0
ifeq ($(CALL_HOOK_OFF),1)
CFLAGS += -DWASM_CALL_HOOK_OFF=1
endif
GC_STRESS ?= 0
GC_STRESS_BYTES ?= 4096
ifeq ($(GC_STRESS),1)
SPILL_POINTERS = 1
CFLAGS += -DMICROPY_GC_ALLOC_THRESHOLD=1 -DWASM_GC_STRESS_BYTES=$(GC_STRESS_BYTES)
endif
SPILL_POINTERS ?= 0
ifeq ($(SPILL_POINTERS),1)
WASM_OPT_FLAGS ?= -O2 --spill-pointers
CFLAGS += -DWASM_GC_COLLECT_ANYWHERE=1
else
WASM_OPT_FLAGS ?= -O2
endif

# Two builds from each link, in the build folder:
#   circuitpython.wasm            the release build: optimized, the C debug information
#                                 (DWARF) stripped: what the page, MCP and the tests load
#   circuitpython.debuginfo.wasm  the same, with the C debug information kept (wasm-opt -g),
#                                 to debug the port's C code in a browser's developer tools
#                                 (board.html?wasm=<build>/circuitpython.debuginfo.wasm)
# The linker's own output is kept as circuitpython.linked.wasm, the source of both.
all: $(BUILD)/.release

$(BUILD)/.release: $(BUILD)/$(PROG)
ifeq ($(WASM_OPT),none)
	$(ECHO) "WASM_OPT=none: $(PROG) left as the linker made it (with its debug information)"
else
	@if [ -z "$(WASM_OPT)" ]; then echo "wasm-opt (binaryen) not found: set WASM_OPT=/path/to/wasm-opt (or WASM_OPT=none to skip optimizing)"; exit 1; fi
	@# A fresh link has its debug information: keep it as the source (an already stripped
	@# release build, after the stamp went missing, isn't one).
	$(Q)if grep -q '.debug_info' $<; then cp $< $(BUILD)/circuitpython.linked.wasm; fi
	$(ECHO) "WASM-OPT $(WASM_OPT_FLAGS) -g -> circuitpython.debuginfo.wasm"
	$(Q)$(WASM_OPT) $(WASM_OPT_FLAGS) -g $(BUILD)/circuitpython.linked.wasm -o $(BUILD)/circuitpython.debuginfo.wasm
	$(ECHO) "WASM-OPT $(WASM_OPT_FLAGS) --strip-debug -> $(PROG) (release)"
	$(Q)$(WASM_OPT) $(WASM_OPT_FLAGS) --strip-debug --strip-producers $(BUILD)/circuitpython.linked.wasm -o $<
endif
	@# What the board has without anything in /lib (modules.json), for the library installer (js/libinstall.mjs)
	$(Q)python3 tools/board_modules.py $(BUILD) > /dev/null
	$(Q)touch $@

test: $(BUILD)/.release
	$(NODE) tests/test_standard.mjs
	$(NODE) tests/test_hardware.mjs

test-all: build-standard/.release build-browser/.release
	$(NODE) tests/test_standard.mjs
	$(NODE) tests/test_hardware.mjs

# supervisor.runtime.usb_connected: the simulated board counts as plugged in to
# a computer (it has a serial console), so code that waits for USB (adafruit_hid's
# find_device) goes on.  Only this file sees CIRCUITPY_USB_DEVICE; the port's
# usb_connected() (supervisor/port.c) returns true.  The USB stack isn't built.
$(BUILD)/shared-bindings/supervisor/Runtime.o: CFLAGS += -UCIRCUITPY_USB_DEVICE -DCIRCUITPY_USB_DEVICE=1
# shared-module/_eve/__init__.c has a static write(), which unistd.h's write() (through mpconfigport.h and mphalport.h)
# would clash with; on a board neither includes unistd.h, so this file is compiled without it (WASM_NO_UNISTD).
$(BUILD)/shared-module/_eve/__init__.o: CFLAGS += -DWASM_NO_UNISTD=1
# usb_video's binding and shared module use descriptor_counts_t and usb_add_interface_string without including
# supervisor/usb.h (usb_audio's include it): on a board it arrives through shared-module/storage/__init__.h, which includes it #if
# CIRCUITPY_USB_DEVICE, which the simulator leaves off (it has no full device stack); so these four objects get it so.
ifneq ($(filter usb_video,$(WASM_MODULES_ON)),)
$(BUILD)/shared-bindings/usb_video/__init__.o $(BUILD)/shared-bindings/usb_video/USBFramebuffer.o \
$(BUILD)/shared-module/usb_video/__init__.o $(BUILD)/shared-module/usb_video/USBFramebuffer.o: CFLAGS += -include supervisor/usb.h
endif

# (sys.stdin/stdout/stderr come from shared/runtime/sys_stdio_mphal.c, through the HAL.)

# Floating constants as every real port builds them (py/circuitpy_defns.mk: gcc's -fsingle-precision-constant): an
# unsuffixed constant meeting a float is single precision, so CircuitPython's code and the libraries compute as on a
# board.  Clang has no such option for C; its OpenCL one sets the same rule (measured 2026-11-28: x * 0.1 and
# a / 12. - 3 compile to float operations with it, through double without; without it 37% of synthio.voct_to_hz's
# inputs gave another last bit than a board).  The port's own files (the simulated hardware, written for C's usual
# double constants) are left out: an object is the port's own when its source is in this folder.
PORT_OWN_OBJ := $(addprefix $(BUILD)/, $(patsubst %.c,%.o,$(wildcard $(SRC_C) $(SRC_C_NO_QSTR))))
$(filter-out $(PORT_OWN_OBJ),$(OBJ)): CFLAGS += $(BOARD_FLOAT_FLAGS)
