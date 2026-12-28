# Browser variant — adds the display pipeline to the base build.
# Hardware modules (digitalio, analogio, busio, etc.) are in the
# base Makefile — shared by both variants.

FROZEN_MANIFEST ?= $(VARIANT_DIR)/manifest_generic.py

# Submodules this variant needs beyond the base port (font tool + frozen libraries).
GIT_SUBMODULES += \
	tools/bitmap_font \
	frozen/Adafruit_CircuitPython_NeoPixel \
	frozen/Adafruit_CircuitPython_framebuf \
	frozen/Adafruit_CircuitPython_Ticks \
	frozen/Adafruit_CircuitPython_asyncio \
	frozen/Adafruit_CircuitPython_BusDevice \
	frozen/Adafruit_CircuitPython_Display_Shapes \
	frozen/Adafruit_CircuitPython_Display_Text \
	frozen/Adafruit_CircuitPython_HID \
	frozen/Adafruit_CircuitPython_Register

# ── DisplayIO rendering pipeline ──
# (CircuitPython 11 keeps two compositors: the classic one in shared-module/<module>/legacy, which every simulated
# board's real firmware uses, and LVGL's in .../lvgl, for CIRCUITPY_DISPLAYIO_LVGL boards; displays' and buses'
# lifetimes are shared-module/displayio/lifetime.c and proxy.c: py/circuitpy_defns.mk.)
CIRCUITPY_DISPLAYIO = 1
# A board that makes a built-in display (board.DISPLAY in its pins.c) keeps it across VMs: CircuitPython 11's own
# test (py/circuitpy_mpconfig.mk); the generic board has one.
CIRCUITPY_BOARD_DISPLAY := $(if $(wildcard $(BOARD_DIR)/pins.c),$(if $(shell grep -lw MP_QSTR_DISPLAY $(BOARD_DIR)/pins.c),1,0),1)
CFLAGS += -DCIRCUITPY_BOARD_DISPLAY=$(CIRCUITPY_BOARD_DISPLAY)

SRC_DISPLAYIO = \
	shared-bindings/displayio/__init__.c \
	shared-bindings/displayio/Bitmap.c \
	shared-bindings/displayio/ColorConverter.c \
	shared-bindings/displayio/Colorspace.c \
	shared-bindings/displayio/Group.c \
	shared-bindings/displayio/Palette.c \
	shared-bindings/displayio/TileGrid.c \
	shared-bindings/displayio/area.c \
	shared-bindings/util.c \
	shared-module/displayio/lifetime.c \
	shared-module/displayio/proxy.c \
	shared-module/displayio/legacy/Bitmap.c \
	shared-module/displayio/legacy/ColorConverter.c \
	shared-module/displayio/legacy/Group.c \
	shared-module/displayio/legacy/Palette.c \
	shared-module/displayio/legacy/TileGrid.c \
	shared-module/displayio/legacy/display_core_scanline.c \
	shared-module/displayio/area.c \
	shared-module/displayio/bus_core.c \
	shared-module/displayio/display_core.c \
	shared-bindings/framebufferio/__init__.c \
	shared-bindings/framebufferio/FramebufferDisplay.c \
	shared-module/framebufferio/__init__.c \
	shared-module/framebufferio/legacy/FramebufferDisplay.c \
	shared-bindings/terminalio/__init__.c \
	shared-bindings/terminalio/Terminal.c \
	shared-module/terminalio/__init__.c \
	shared-module/terminalio/Terminal.c \
	shared-bindings/fontio/__init__.c \
	shared-bindings/fontio/BuiltinFont.c \
	shared-bindings/fontio/Glyph.c \
	shared-module/fontio/__init__.c \
	shared-module/fontio/BuiltinFont.c

# Display resources: built-in font bitmap + Blinka sprite
TRANSLATION ?= en_US
CIRCUITPY_DISPLAY_FONT ?= "../../tools/fonts/ter-u12n.bdf"
CIRCUITPY_FONT_EXTRA_CHARACTERS ?= ""

AUTOGEN_DISPLAY = $(BUILD)/autogen_display_resources-$(TRANSLATION).c
SRC_DISPLAYIO += $(AUTOGEN_DISPLAY)

$(AUTOGEN_DISPLAY): ../../tools/gen_display_resources.py $(TOP)/locale/$(TRANSLATION).po Makefile | $(HEADER_BUILD)
	$(STEPECHO) "GEN $@"
	$(Q)install -d $(BUILD)/genhdr
	$(Q)$(PYTHON) ../../tools/gen_display_resources.py \
		--font $(CIRCUITPY_DISPLAY_FONT) \
		--sample_file $(TOP)/locale/$(TRANSLATION).po \
		--extra_characters $(CIRCUITPY_FONT_EXTRA_CHARACTERS) \
		--output_c_file $@

# displayio.OnDiskBitmap: the real module, reading files from the FAT drive.
SRC_DISPLAYIO += \
	shared-bindings/displayio/OnDiskBitmap.c \
	shared-module/displayio/legacy/OnDiskBitmap.c

SRC_C += $(SRC_DISPLAYIO)

# ── Port-specific display files ──
SRC_C += \
	supervisor/shared/display.c \
	supervisor/shared/status_bar.c \
	common-hal/displayio/__init__.c

# The generic board's display, a framebuffer the page draws (board_display.c's
# board_init): for a board without a board.c of its own.  A board with one has
# its own displays, or none; built with these it also carried the 345 KiB
# buffer and its exports, which made a board with no screen look to the hosts
# as if it had the generic one.
ifeq ($(wildcard $(BOARD_DIR)/board.c),)
CFLAGS += -DWASM_GENERIC_DISPLAY=1
SRC_C += \
	wasm_framebuffer.c \
	board_display.c
endif

# ── Display utility modules (browser only) ──
CFLAGS += -DCIRCUITPY_VECTORIO=1
CFLAGS += -DCIRCUITPY_BITMAPTOOLS=1
SRC_C += \
	shared-bindings/vectorio/__init__.c \
	shared-bindings/vectorio/Circle.c \
	shared-bindings/vectorio/Polygon.c \
	shared-bindings/vectorio/Rectangle.c \
	shared-bindings/vectorio/VectorShape.c \
	shared-module/vectorio/__init__.c \
	shared-module/vectorio/Circle.c \
	shared-module/vectorio/Polygon.c \
	shared-module/vectorio/Rectangle.c \
	shared-module/vectorio/legacy/VectorShape.c \
	shared-bindings/bitmaptools/__init__.c \
	shared-module/bitmaptools/__init__.c

# (The full-build modules: mpconfigvariant_modules.mk, read after the board's settings, which can turn
# some off.)

