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
	frozen/Adafruit_CircuitPython_BusDevice \
	frozen/Adafruit_CircuitPython_Display_Shapes \
	frozen/Adafruit_CircuitPython_Display_Text \
	frozen/Adafruit_CircuitPython_HID \
	frozen/Adafruit_CircuitPython_Register

# ── DisplayIO rendering pipeline ──
CIRCUITPY_DISPLAYIO = 1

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
	shared-module/displayio/__init__.c \
	shared-module/displayio/Bitmap.c \
	shared-module/displayio/ColorConverter.c \
	shared-module/displayio/Group.c \
	shared-module/displayio/Palette.c \
	shared-module/displayio/TileGrid.c \
	shared-module/displayio/area.c \
	shared-module/displayio/bus_core.c \
	shared-module/displayio/display_core.c \
	shared-bindings/framebufferio/__init__.c \
	shared-bindings/framebufferio/FramebufferDisplay.c \
	shared-module/framebufferio/__init__.c \
	shared-module/framebufferio/FramebufferDisplay.c \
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
	shared-module/displayio/OnDiskBitmap.c

SRC_C += $(SRC_DISPLAYIO)

# ── Port-specific display files ──
SRC_C += \
	supervisor/shared/display.c \
	supervisor/status_bar.c \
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
	shared-module/vectorio/VectorShape.c \
	shared-bindings/bitmaptools/__init__.c \
	shared-module/bitmaptools/__init__.c

# ── The modules a full CircuitPython build has that need nothing board-specific ──
# (tools/compare_modules.sh found them missing on the Pico 2 W; the other boards' real full builds have them
# too.)  Their sources and libraries as py/circuitpy_defns.mk builds them.
CFLAGS += -DCIRCUITPY_ATEXIT=1 -DCIRCUITPY_BITBANGIO=1 -DCIRCUITPY_BITOPS=1 -DCIRCUITPY_CODEOP=1 \
	-DCIRCUITPY_BUSDEVICE=1 -DCIRCUITPY_PIXELMAP=1 -DCIRCUITPY_TILEPALETTEMAPPER=1 -DCIRCUITPY_LVFONTIO=1 \
	-DCIRCUITPY_BITMAPFILTER=1 -DCIRCUITPY_GIFIO=1 -DCIRCUITPY_JPEGIO=1 -DCIRCUITPY_QRIO=1
SRC_C += \
	shared-bindings/atexit/__init__.c shared-module/atexit/__init__.c \
	shared-bindings/bitbangio/__init__.c shared-bindings/bitbangio/I2C.c shared-bindings/bitbangio/SPI.c \
	shared-module/bitbangio/__init__.c shared-module/bitbangio/I2C.c shared-module/bitbangio/SPI.c \
	shared-bindings/bitops/__init__.c shared-module/bitops/__init__.c \
	shared-bindings/codeop/__init__.c \
	shared-bindings/adafruit_bus_device/__init__.c shared-bindings/adafruit_bus_device/i2c_device/I2CDevice.c \
	shared-bindings/adafruit_bus_device/spi_device/SPIDevice.c shared-module/adafruit_bus_device/__init__.c \
	shared-module/adafruit_bus_device/i2c_device/I2CDevice.c shared-module/adafruit_bus_device/spi_device/SPIDevice.c \
	shared-bindings/tilepalettemapper/__init__.c shared-bindings/tilepalettemapper/TilePaletteMapper.c \
	shared-module/tilepalettemapper/__init__.c shared-module/tilepalettemapper/TilePaletteMapper.c \
	shared-bindings/lvfontio/__init__.c shared-bindings/lvfontio/OnDiskFont.c \
	shared-module/lvfontio/__init__.c shared-module/lvfontio/OnDiskFont.c \
	shared-bindings/bitmapfilter/__init__.c shared-module/bitmapfilter/__init__.c \
	shared-bindings/gifio/__init__.c shared-bindings/gifio/GifWriter.c shared-bindings/gifio/OnDiskGif.c \
	shared-module/gifio/__init__.c shared-module/gifio/GifWriter.c shared-module/gifio/OnDiskGif.c \
	shared-bindings/jpegio/__init__.c shared-bindings/jpegio/JpegDecoder.c shared-module/jpegio/JpegDecoder.c \
	shared-bindings/qrio/__init__.c shared-bindings/qrio/PixelPolicy.c shared-bindings/qrio/QRDecoder.c \
	shared-bindings/qrio/QRInfo.c shared-module/qrio/__init__.c shared-module/qrio/QRDecoder.c
SRC_C += $(patsubst ../../%,%,$(wildcard ../../shared-bindings/_pixelmap/*.c ../../shared-module/_pixelmap/*.c))
SRC_MOD += lib/AnimatedGIF/gif.c lib/tjpgd/src/tjpgd.c \
	lib/quirc/lib/decode.c lib/quirc/lib/identify.c lib/quirc/lib/quirc.c lib/quirc/lib/version_db.c
$(BUILD)/lib/AnimatedGIF/gif.o: CFLAGS += -DCIRCUITPY
$(BUILD)/lib/tjpgd/src/tjpgd.o: CFLAGS += -Wno-shadow -Wno-cast-align
$(BUILD)/lib/quirc/lib/%.o: CFLAGS += -Wno-type-limits -Wno-shadow -Wno-sign-compare -include shared-module/qrio/quirc_alloc.h

