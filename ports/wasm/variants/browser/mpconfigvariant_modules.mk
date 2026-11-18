# This file is part of the CircuitPython project: https://circuitpython.org
# SPDX-License-Identifier: MIT
#
# (Read by the Makefile after the board's mpconfigboard.mk, so a board's WASM_MODULES_OFF counts.)
# ── The modules a full CircuitPython build has that need nothing board-specific ──
# atexit, bitbangio, bitops, codeop, adafruit_bus_device, _pixelmap, tilepalettemapper, lvfontio, bitmapfilter,
# gifio, jpegio, qrio: their sources and libraries as py/circuitpy_defns.mk builds them.  A board whose real
# firmware lacks some lists them in WASM_MODULES_OFF (its mpconfigboard.mk), so its module set stays its
# real firmware's (tools/compare_modules.sh checks it).
WASM_MODULES_OFF ?=
wasm_on = $(if $(filter $(1),$(WASM_MODULES_OFF)),,$(2))
CFLAGS += -DCIRCUITPY_ATEXIT=$(if $(filter atexit,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,atexit,shared-bindings/atexit/__init__.c shared-module/atexit/__init__.c)
CFLAGS += -DCIRCUITPY_BITBANGIO=$(if $(filter bitbangio,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,bitbangio,shared-bindings/bitbangio/__init__.c shared-bindings/bitbangio/I2C.c shared-bindings/bitbangio/SPI.c shared-module/bitbangio/__init__.c shared-module/bitbangio/I2C.c shared-module/bitbangio/SPI.c)
CFLAGS += -DCIRCUITPY_BITOPS=$(if $(filter bitops,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,bitops,shared-bindings/bitops/__init__.c shared-module/bitops/__init__.c)
CFLAGS += -DCIRCUITPY_CODEOP=$(if $(filter codeop,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,codeop,shared-bindings/codeop/__init__.c)
CFLAGS += -DCIRCUITPY_BUSDEVICE=$(if $(filter adafruit_bus_device,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,adafruit_bus_device,shared-bindings/adafruit_bus_device/__init__.c shared-bindings/adafruit_bus_device/i2c_device/I2CDevice.c shared-bindings/adafruit_bus_device/spi_device/SPIDevice.c shared-module/adafruit_bus_device/__init__.c shared-module/adafruit_bus_device/i2c_device/I2CDevice.c shared-module/adafruit_bus_device/spi_device/SPIDevice.c)
CFLAGS += -DCIRCUITPY_PIXELMAP=$(if $(filter _pixelmap,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,_pixelmap,$(patsubst ../../%,%,$(wildcard ../../shared-bindings/_pixelmap/*.c ../../shared-module/_pixelmap/*.c)))
CFLAGS += -DCIRCUITPY_TILEPALETTEMAPPER=$(if $(filter tilepalettemapper,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,tilepalettemapper,shared-bindings/tilepalettemapper/__init__.c shared-bindings/tilepalettemapper/TilePaletteMapper.c shared-module/tilepalettemapper/__init__.c shared-module/tilepalettemapper/TilePaletteMapper.c)
CFLAGS += -DCIRCUITPY_LVFONTIO=$(if $(filter lvfontio,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,lvfontio,shared-bindings/lvfontio/__init__.c shared-bindings/lvfontio/OnDiskFont.c shared-module/lvfontio/__init__.c shared-module/lvfontio/OnDiskFont.c)
CFLAGS += -DCIRCUITPY_BITMAPFILTER=$(if $(filter bitmapfilter,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,bitmapfilter,shared-bindings/bitmapfilter/__init__.c shared-module/bitmapfilter/__init__.c)
CFLAGS += -DCIRCUITPY_GIFIO=$(if $(filter gifio,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,gifio,shared-bindings/gifio/__init__.c shared-bindings/gifio/GifWriter.c shared-bindings/gifio/OnDiskGif.c shared-module/gifio/__init__.c shared-module/gifio/GifWriter.c shared-module/gifio/OnDiskGif.c)
SRC_MOD += $(call wasm_on,gifio,lib/AnimatedGIF/gif.c)
CFLAGS += -DCIRCUITPY_JPEGIO=$(if $(filter jpegio,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,jpegio,shared-bindings/jpegio/__init__.c shared-bindings/jpegio/JpegDecoder.c shared-module/jpegio/JpegDecoder.c)
SRC_MOD += $(call wasm_on,jpegio,lib/tjpgd/src/tjpgd.c)
CFLAGS += -DCIRCUITPY_QRIO=$(if $(filter qrio,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,qrio,shared-bindings/qrio/__init__.c shared-bindings/qrio/PixelPolicy.c shared-bindings/qrio/QRDecoder.c shared-bindings/qrio/QRInfo.c shared-module/qrio/__init__.c shared-module/qrio/QRDecoder.c)
GIT_SUBMODULES += $(call wasm_on,qrio,lib/quirc)     # (a submodule: make submodules fetches it for a fresh clone)
SRC_MOD += $(call wasm_on,qrio,lib/quirc/lib/decode.c lib/quirc/lib/identify.c lib/quirc/lib/quirc.c lib/quirc/lib/version_db.c)
CFLAGS += -DCIRCUITPY_ZLIB=$(if $(filter zlib,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,zlib,shared-bindings/zlib/__init__.c shared-module/zlib/__init__.c)
SRC_MOD += $(call wasm_on,zlib,lib/uzlib/tinflate.c lib/uzlib/tinfzlib.c lib/uzlib/tinfgzip.c lib/uzlib/adler32.c lib/uzlib/crc32.c)
$(BUILD)/lib/uzlib/tinflate.o: CFLAGS += -Wno-missing-braces -Wno-missing-prototypes
$(BUILD)/lib/AnimatedGIF/gif.o: CFLAGS += -DCIRCUITPY
$(BUILD)/lib/tjpgd/src/tjpgd.o: CFLAGS += -Wno-shadow -Wno-cast-align
$(BUILD)/lib/quirc/lib/%.o: CFLAGS += -Wno-type-limits -Wno-shadow -Wno-sign-compare -include shared-module/qrio/quirc_alloc.h

# The display buses and onewireio (the port's OneWire.c, its slots done by the host), as every browser board's
# real firmware has them (the MagTag lacks paralleldisplaybus): one list here, not each board's own.
CFLAGS += -DCIRCUITPY_FOURWIRE=$(if $(filter fourwire,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,fourwire,shared-bindings/fourwire/__init__.c shared-bindings/fourwire/FourWire.c shared-module/fourwire/__init__.c shared-module/fourwire/FourWire.c)
CFLAGS += -DCIRCUITPY_BUSDISPLAY=$(if $(filter busdisplay,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,busdisplay,shared-bindings/busdisplay/__init__.c shared-bindings/busdisplay/BusDisplay.c shared-module/busdisplay/__init__.c shared-module/busdisplay/BusDisplay.c)
CFLAGS += -DCIRCUITPY_EPAPERDISPLAY=$(if $(filter epaperdisplay,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,epaperdisplay,shared-bindings/epaperdisplay/__init__.c shared-bindings/epaperdisplay/EPaperDisplay.c shared-module/epaperdisplay/__init__.c shared-module/epaperdisplay/EPaperDisplay.c)
CFLAGS += -DCIRCUITPY_I2CDISPLAYBUS=$(if $(filter i2cdisplaybus,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,i2cdisplaybus,shared-bindings/i2cdisplaybus/__init__.c shared-bindings/i2cdisplaybus/I2CDisplayBus.c shared-module/i2cdisplaybus/__init__.c shared-module/i2cdisplaybus/I2CDisplayBus.c)
CFLAGS += -DCIRCUITPY_PARALLELDISPLAYBUS=$(if $(filter paralleldisplaybus,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,paralleldisplaybus,shared-bindings/paralleldisplaybus/__init__.c shared-bindings/paralleldisplaybus/ParallelBus.c common-hal/paralleldisplaybus/ParallelBus.c)
CFLAGS += -DCIRCUITPY_ONEWIREIO=$(if $(filter onewireio,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,onewireio,shared-bindings/onewireio/__init__.c shared-bindings/onewireio/OneWire.c shared-module/onewireio/__init__.c common-hal/onewireio/OneWire.c)

# nvm (microcontroller.nvm): every browser board's real firmware has it; the port's store (common-hal/nvm).
CFLAGS += -DCIRCUITPY_NVM=$(if $(filter nvm,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,nvm,shared-bindings/nvm/__init__.c shared-bindings/nvm/ByteArray.c common-hal/nvm/ByteArray.c)
