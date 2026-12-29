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
SRC_C += $(call wasm_on,busdisplay,shared-bindings/busdisplay/__init__.c shared-bindings/busdisplay/BusDisplay.c shared-module/busdisplay/__init__.c shared-module/busdisplay/legacy/BusDisplay.c)
CFLAGS += -DCIRCUITPY_EPAPERDISPLAY=$(if $(filter epaperdisplay,$(WASM_MODULES_OFF)),0,1)
# The fast e-paper drive (CircuitPython 11, py/circuitpy_mpconfig.mk: on with epaperdisplay), as every simulated
# board's port leaves it (only the ESP32-C3/C5/C6, small-flash SAMDs and internal-flash nRFs turn it off).
CFLAGS += -DCIRCUITPY_EPAPERDISPLAY_FAST=$(if $(filter epaperdisplay,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,epaperdisplay,shared-bindings/epaperdisplay/__init__.c shared-bindings/epaperdisplay/EPaperDisplay.c shared-module/epaperdisplay/__init__.c shared-module/epaperdisplay/EPaperDisplay.c shared-module/epaperdisplay/legacy/EPaperDisplay.c shared-module/epaperdisplay/epaper_core.c shared-module/epaperdisplay/lag_drive.c)
CFLAGS += -DCIRCUITPY_I2CDISPLAYBUS=$(if $(filter i2cdisplaybus,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,i2cdisplaybus,shared-bindings/i2cdisplaybus/__init__.c shared-bindings/i2cdisplaybus/I2CDisplayBus.c shared-module/i2cdisplaybus/__init__.c shared-module/i2cdisplaybus/I2CDisplayBus.c)
CFLAGS += -DCIRCUITPY_PARALLELDISPLAYBUS=$(if $(filter paralleldisplaybus,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,paralleldisplaybus,shared-bindings/paralleldisplaybus/__init__.c shared-bindings/paralleldisplaybus/ParallelBus.c shared-module/paralleldisplaybus/ParallelBus.c common-hal/paralleldisplaybus/ParallelBus.c)
CFLAGS += -DCIRCUITPY_ONEWIREIO=$(if $(filter onewireio,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,onewireio,shared-bindings/onewireio/__init__.c shared-bindings/onewireio/OneWire.c shared-module/onewireio/__init__.c common-hal/onewireio/OneWire.c)

# nvm (microcontroller.nvm): every browser board's real firmware has it; the port's store (common-hal/nvm).
CFLAGS += -DCIRCUITPY_NVM=$(if $(filter nvm,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,nvm,shared-bindings/nvm/__init__.c shared-bindings/nvm/ByteArray.c common-hal/nvm/ByteArray.c)

# hashlib: CircuitPython's own (shared-bindings/hashlib: new("sha256" or "sha1"), update, digest, digest_size),
# as the boards whose firmware has it (the web workflow's) have it, over mbedtls 4.2.0's PSA hashing as
# py/circuitpy_defns.mk builds it for a board without ssl (CIRCUITPY_HASHLIB_MBEDTLS_ONLY: the port's ssl is a
# Python stand-in).  lib/mbedtls is a submodule, and its nested tf-psa-crypto and framework are fetched by name
# (tools/fetch_submodules.sh does, as CircuitPython's tools/ci_fetch_deps.py does).
ifeq ($(filter hashlib,$(WASM_MODULES_OFF)),)
GIT_SUBMODULES += lib/mbedtls
CFLAGS += -DCIRCUITPY_HASHLIB=1 -DCIRCUITPY_HASHLIB_MBEDTLS=1 -DCIRCUITPY_HASHLIB_MBEDTLS_ONLY=1
SRC_C += shared-bindings/hashlib/__init__.c shared-bindings/hashlib/Hash.c shared-module/hashlib/__init__.c shared-module/hashlib/Hash.c
SRC_MOD += \
	$(addprefix lib/mbedtls/tf-psa-crypto/core/, psa_crypto.c psa_crypto_client.c psa_crypto_slot_management.c psa_util.c) \
	$(addprefix lib/mbedtls/tf-psa-crypto/drivers/builtin/src/, psa_crypto_hash.c psa_util_internal.c sha1.c sha256.c) \
	$(addprefix lib/mbedtls/tf-psa-crypto/platform/, platform.c platform_util.c) \
	lib/mbedtls/tf-psa-crypto/utilities/constant_time.c \
	lib/mbedtls_config/hashlib_psa_port.c
MBEDTLS_HASHLIB_GEN := $(BUILD)/tf-psa-crypto
MBEDTLS_HASHLIB_WRAPPERS_H := $(MBEDTLS_HASHLIB_GEN)/psa_crypto_driver_wrappers.h
MBEDTLS_HASHLIB_WRAPPERS_C := $(MBEDTLS_HASHLIB_GEN)/psa_crypto_driver_wrappers_no_static.c
SRC_MOD += $(MBEDTLS_HASHLIB_WRAPPERS_C:$(BUILD)/%=%)
$(MBEDTLS_HASHLIB_WRAPPERS_C): $(MBEDTLS_HASHLIB_WRAPPERS_H)
	@true
$(MBEDTLS_HASHLIB_WRAPPERS_H): $(TOP)/lib/mbedtls/tf-psa-crypto/scripts/generate_driver_wrappers.py
	$(ECHO) "GEN $@"
	$(Q)mkdir -p $(MBEDTLS_HASHLIB_GEN)
	$(Q)PYTHONPATH=$(TOP)/lib/mbedtls/framework/scripts $(PYTHON) $< $(MBEDTLS_HASHLIB_GEN)
CFLAGS += -I$(MBEDTLS_HASHLIB_GEN) \
	-isystem $(TOP)/lib/mbedtls/tf-psa-crypto/include \
	-isystem $(TOP)/lib/mbedtls/tf-psa-crypto/drivers/builtin/include \
	-isystem $(TOP)/lib/mbedtls/tf-psa-crypto/drivers/builtin/src \
	-isystem $(TOP)/lib/mbedtls/tf-psa-crypto/core \
	-isystem $(TOP)/lib/mbedtls/tf-psa-crypto/dispatch \
	-isystem $(TOP)/lib/mbedtls/tf-psa-crypto/extras \
	-isystem $(TOP)/lib/mbedtls/tf-psa-crypto/platform \
	-isystem $(TOP)/lib/mbedtls/tf-psa-crypto/utilities \
	-DTF_PSA_CRYPTO_CONFIG_FILE='"$(TOP)/ports/wasm/port/tf_psa_crypto_config_hashlib.h"'
endif

# hardwarekey and cryptography: the ESP32-S2's eFuse keys (board.EFUSE_KEY0 to EFUSE_KEY5) and what uses them, built
# on request (WASM_MODULES_ON) for the boards whose real firmware has them (the MagTag).  The keys are the host's
# (js/devices/efuse.mjs: blank until one is burned through MCP), loaded at each chip start (common-hal/hardwarekey);
# cryptography is CircuitPython's own but for its RSA key, whose Digital Signature peripheral the port simulates
# (common-hal/cryptography), over mbedtls's bignums and PSA's AES; its ec module verifies with PSA's P-256 ECDSA.
ifneq ($(filter hardwarekey,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_HARDWAREKEY=1
SRC_C += shared-bindings/hardwarekey/__init__.c shared-bindings/hardwarekey/HardwareKey.c \
	shared-module/hardwarekey/HardwareKey.c common-hal/hardwarekey/__init__.c common-hal/hardwarekey/HardwareKey.c
endif
ifneq ($(filter cryptography,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_CRYPTOGRAPHY=1
SRC_C += $(filter-out shared-module/cryptography/hazmat/primitives/asymmetric/rsa/DigitalSignatureKey.c, \
	$(sort $(patsubst ../../%,%,$(shell find ../../shared-bindings/cryptography ../../shared-module/cryptography -name '*.c')))) \
	common-hal/cryptography/hazmat/primitives/asymmetric/rsa/DigitalSignatureKey.c
SRC_MOD += $(addprefix lib/mbedtls/tf-psa-crypto/drivers/builtin/src/, \
	bignum.c bignum_core.c ecp.c ecp_curves.c ecdsa.c psa_crypto_ecp.c aes.c psa_crypto_cipher.c cipher.c cipher_wrap.c) \
	$(addprefix lib/mbedtls/tf-psa-crypto/utilities/, asn1parse.c asn1write.c)
# (It sizes signatures with MBEDTLS_ECDSA_MAX_LEN, which ESP-IDF's mbedtls headers bring in by the way and
# TF-PSA-Crypto's psa_util.h doesn't: given here.)
$(BUILD)/shared-bindings/cryptography/%.o $(BUILD)/shared-module/cryptography/%.o: \
	CFLAGS += -DMBEDTLS_DECLARE_PRIVATE_IDENTIFIERS -include mbedtls/private/ecdsa.h
endif

# async_spi: SPI transfers awaited in asyncio (shared-bindings/async_spi, its Lock and awaitables from
# supervisor/shared/awaitable.c), built on request (WASM_MODULES_ON) for the boards whose real firmware has it (the
# RP2040 and RP2350 ones), over the host's SPI devices as busio.SPI is (common-hal/async_spi).
ifneq ($(filter async_spi,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_ASYNC_SPI=1
SRC_C += shared-bindings/async_spi/__init__.c shared-bindings/async_spi/SPI.c \
	common-hal/async_spi/__init__.c common-hal/async_spi/SPI.c supervisor/shared/awaitable.c
endif

# picogame: CircuitPython's game engine (shared-bindings/picogame, shared-module/picogame), built on request
# (WASM_MODULES_ON) for the boards whose real firmware has it (the RP2350 ones), with its strip-rendering Display
# (CIRCUITPY_PICOGAME_FAST_DISPLAY: a real RP2 board builds it because its busio sends asynchronously; here busio's
# sends are the host's, synchronous, which the Display also takes).  No RGB444 (no panel on the board declares it).
# A board sets the rest as its real mpconfigboard.mk does: WASM_PICOGAME_FRAMEBUFFER (the RAM framebuffer target,
# the DVI boards'), WASM_PICOGAME3D (picogame3d: mode7, road, raycast, project), and with it WASM_PICOGAME3D_FLOAT,
# the chip's choice (shared-module/picogame3d/__init__.h: float on a chip with an FPU, such as the RP2350, else 16.16
# fixed point; here the compiler's own test would say fixed).
WASM_PICOGAME_FRAMEBUFFER ?= 0
WASM_PICOGAME3D ?= 0
WASM_PICOGAME3D_FLOAT ?= 0
ifneq ($(filter picogame,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_PICOGAME=1 -DCIRCUITPY_PICOGAME_FAST_DISPLAY=1 -DCIRCUITPY_PICOGAME_RGB444=0 \
	-DCIRCUITPY_PICOGAME_FRAMEBUFFER=$(WASM_PICOGAME_FRAMEBUFFER) -DCIRCUITPY_PICOGAME3D=$(WASM_PICOGAME3D)
SRC_C += $(patsubst ../../%,%,$(wildcard ../../shared-bindings/picogame/*.c ../../shared-module/picogame/*.c))
ifeq ($(WASM_PICOGAME3D),1)
CFLAGS += -DCIRCUITPY_PICOGAME3D_FLOAT=$(WASM_PICOGAME3D_FLOAT)
SRC_C += $(patsubst ../../%,%,$(wildcard ../../shared-bindings/picogame3d/*.c ../../shared-module/picogame3d/*.c))
endif
endif

# _airlift and socketpool: an AirLift's ESP32 (nina-fw) shared by the core and libraries such as ESP32SPI, and the
# core's sockets over it, CircuitPython's own (shared-module/_airlift), built on request (WASM_MODULES_ON) for the
# boards whose real firmware has them (the PyPortal), on the board's CIRCUITPY_AIRLIFT_* pins and its SPI bus; the
# ESP32 is the simulated one (js/devices/esp32spi.mjs).  (SocketPool() takes only the core's own network interface,
# which Python can't reach, as on the board: the web workflow uses it, below.)
ifneq ($(filter airlift,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_AIRLIFT=1 -DCIRCUITPY_SOCKETPOOL=1
SRC_C += shared-bindings/_airlift/__init__.c \
	$(addprefix shared-module/_airlift/, __init__.c network.c socketpool.c transport.c) \
	$(addprefix shared-bindings/socketpool/, __init__.c SocketPool.c Socket.c)
endif

# The Wi-Fi radio C code sees (port/wifi_sim.c: the web workflow, ESP-NOW, os.uname()'s nodename) on the boards with
# the Wi-Fi stand-ins (modules/network_sim), one radio with the wifi stand-in programs import (its state _simnet's).
# CIRCUITPY_WIFI, as the boards' firmware has it, for the C code that asks: os.uname().nodename is the hostname.
ifneq ($(filter wifi,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_WIFI=1
SRC_C += port/wifi_sim.c supervisor/shared/network.c
endif

# The web workflow: CircuitPython's own (supervisor/shared/web_workflow, and supervisor/shared/workflow.c, which starts
# it and runs it in the background): the file browser, the serial page (a websocket), the display page and the file
# API over HTTP, given CIRCUITPY_WIFI_SSID, CIRCUITPY_WIFI_PASSWORD and CIRCUITPY_WEB_API_PASSWORD in settings.toml.
# Built on request (WASM_MODULES_ON) for the boards whose real firmware has it: over an AirLift (the PyPortal's and
# the Fruit Jam's mpconfigboard.mk: CIRCUITPY_WEB_WORKFLOW = 1, CIRCUITPY_MDNS = 0, so reached by address), with
# _airlift; over the Wi-Fi radio (the MagTag, the Pico 2 W, the Unicorns: CIRCUITPY_MDNS too), with its own sockets
# and mDNS server on the network bridge (port/socketpool_sim.c, port/mdns_sim.c: programs' are the stand-ins').
# Its pages are compressed into the build as supervisor/supervisor.mk does it (tools/gen_web_workflow_static.py).
ifneq ($(filter web_workflow,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_WEB_WORKFLOW=1
ifeq ($(filter airlift,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_SOCKETPOOL=1 -DCIRCUITPY_MDNS=1
SRC_C += port/socketpool_sim.c port/mdns_sim.c
endif
# /cp/devices.json's creator_id and creation_id: the board's USB IDs, as supervisor/supervisor.mk gives them.
CFLAGS += -DCIRCUITPY_CREATOR_ID=$(USB_VID) -DCIRCUITPY_CREATION_ID=$(USB_PID)
SRC_C += supervisor/shared/workflow.c \
	$(addprefix supervisor/shared/web_workflow/, web_workflow.c websocket.c display_stream.c)
SRC_C_NO_QSTR += $(BUILD)/autogen_web_workflow_static.c
WEB_WORKFLOW_STATIC = $(sort $(wildcard $(TOP)/supervisor/shared/web_workflow/static/*))
$(BUILD)/autogen_web_workflow_static.c: $(TOP)/tools/gen_web_workflow_static.py $(WEB_WORKFLOW_STATIC) | $(HEADER_BUILD)
	$(STEPECHO) "GEN $@"
	$(Q)$(PYTHON) $< --output_c_file $@ $(WEB_WORKFLOW_STATIC)
endif

# hmac: CircuitPython's own (shared-bindings/hmac: new, update, digest, hexdigest, copy, compare_digest), built on
# request (WASM_MODULES_ON) for the boards whose real firmware has it, over hashlib's PSA core with HMAC added
# (port/tf_psa_crypto_config_hashlib.h) and mbedtls's own HMAC (psa_crypto_mac.c).
ifneq ($(filter hmac,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_HMAC=1
SRC_C += shared-bindings/hmac/__init__.c shared-bindings/hmac/HMAC.c shared-module/hmac/__init__.c shared-module/hmac/HMAC.c
SRC_MOD += lib/mbedtls/tf-psa-crypto/drivers/builtin/src/psa_crypto_mac.c
endif

# watchdog (microcontroller.watchdog): every browser board's real firmware has it; each chip family's rules
# (common-hal/watchdog, WASM_WDT_FAMILY).
CFLAGS += -DCIRCUITPY_WATCHDOG=$(if $(filter watchdog,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,watchdog,shared-bindings/watchdog/__init__.c shared-bindings/watchdog/WatchDogMode.c shared-bindings/watchdog/WatchDogTimer.c common-hal/watchdog/WatchDogTimer.c)

# countio: every real board's firmware has it (the host counts a pin's edges: common-hal/countio, js/bus.mjs).
CFLAGS += -DCIRCUITPY_COUNTIO=$(if $(filter countio,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,countio,shared-bindings/countio/__init__.c shared-bindings/countio/Counter.c shared-bindings/countio/Edge.c common-hal/countio/Counter.c)
# frequencyio: only some boards' firmware has it (the SAMD and ESP32 ones here), so a board asks for it
# (WASM_MODULES_ON in its mpconfigboard.mk).
ifneq ($(filter frequencyio,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_FREQUENCYIO=1
SRC_C += shared-bindings/frequencyio/__init__.c shared-bindings/frequencyio/FrequencyIn.c common-hal/frequencyio/FrequencyIn.c
endif

# (CircuitPython's own audio: audio_c.mk, read for every variant.)

# keypad_demux (DemuxKeyMatrix: a key matrix through a demultiplexer, CircuitPython's own C over digitalio), as the
# boards whose real firmware has it (the PyPortal and Titano's hasn't: their WASM_MODULES_OFF).
CFLAGS += -DCIRCUITPY_KEYPAD_DEMUX=$(if $(filter keypad_demux,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,keypad_demux,shared-bindings/keypad_demux/__init__.c shared-bindings/keypad_demux/DemuxKeyMatrix.c shared-module/keypad_demux/__init__.c shared-module/keypad_demux/DemuxKeyMatrix.c)

# analogbufio (BufferedIn: the port's common-hal, an analog pin's levels in time from the host), as the boards whose
# real firmware has it (the RP2 boards, the MagTag; the PyPortal's, Titano's and Bluefruit's hasn't: WASM_MODULES_OFF).
CFLAGS += -DCIRCUITPY_ANALOGBUFIO=$(if $(filter analogbufio,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,analogbufio,shared-bindings/analogbufio/__init__.c shared-bindings/analogbufio/BufferedIn.c common-hal/analogbufio/BufferedIn.c)

# i2ctarget (I2CTarget: the board as an I2C target, a controller part's transfers played to it by the host), as the
# boards whose real firmware has it (the MagTag's and Bluefruit's hasn't: WASM_MODULES_OFF).
CFLAGS += -DCIRCUITPY_I2CTARGET=$(if $(filter i2ctarget,$(WASM_MODULES_OFF)),0,1)
SRC_C += $(call wasm_on,i2ctarget,shared-bindings/i2ctarget/__init__.c shared-bindings/i2ctarget/I2CTarget.c common-hal/i2ctarget/I2CTarget.c)

# spitarget (SPITarget: the board as an SPI target, a controller part's transfers clocked into its packet), built on
# request (WASM_MODULES_ON) for the boards whose real firmware has it (the SAMD51 ones here).
ifneq ($(filter spitarget,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_SPITARGET=1
SRC_C += shared-bindings/spitarget/__init__.c shared-bindings/spitarget/SPITarget.c common-hal/spitarget/SPITarget.c
endif

# ps2io (Ps2: a PS/2 port, a keyboard part on its pins), built on request (WASM_MODULES_ON) for the boards whose
# real firmware has it (the SAMD and ESP32 ones here).
ifneq ($(filter ps2io,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_PS2IO=1
SRC_C += shared-bindings/ps2io/__init__.c shared-bindings/ps2io/Ps2.c common-hal/ps2io/Ps2.c
endif

# cyw43 (CircuitPython's own binding, ports/raspberrypi/bindings/cyw43: power management, CywPin), built on request
# (WASM_MODULES_ON) for the boards with a CYW43439 (the Pico W and Pico 2 W ones), over shims/cyw43 (the driver's and
# the SDK's headers it includes) and port/cyw43.c (the chip's state).
ifneq ($(filter cyw43,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_CYW43=1 -Ishims/cyw43
SRC_C += ports/raspberrypi/bindings/cyw43/__init__.c port/cyw43.c
endif

# samd (CircuitPython's own binding, ports/atmel-samd/bindings/samd: samd.clock), built on request (WASM_MODULES_ON) for
# the SAMD51 boards, over CircuitPython's own SAMD51 clock code (peripherals/samd/sam_d5x_e5x/clocks.c) and asf4's
# device header, the clock peripherals as static registers (shims/samd, port/samd_clocks.c: its clock_init() at start).
ifneq ($(filter samd,$(WASM_MODULES_ON)),)
SAMD_TOP = ../atmel-samd
# (its submodules, for make submodules: a fresh clone has them empty; the verification at 394 found it)
GIT_SUBMODULES += ports/atmel-samd/asf4 ports/atmel-samd/peripherals
CFLAGS += -DCIRCUITPY_SAMD=1 -DSAM_D5X_E5X -Ishims/samd -I$(SAMD_TOP)/asf4/samd51/include -I$(SAMD_TOP)/asf4_conf/samd51 -I$(SAMD_TOP)/peripherals
SRC_C += ports/atmel-samd/bindings/samd/__init__.c ports/atmel-samd/bindings/samd/Clock.c \
	ports/atmel-samd/peripherals/samd/sam_d5x_e5x/clocks.c ports/atmel-samd/peripherals/samd/clocks.c port/samd_clocks.c
endif

# picodvi (CircuitPython's own binding, ports/raspberrypi/bindings/picodvi: Framebuffer, shown with framebufferio;
# AudioOut, the sound in the DVI signal, with audiocore, as ports/raspberrypi/mpconfigport.mk has it on the RP2350),
# built on request (WASM_MODULES_ON) for the RP2350 boards, over the port's own common-hal/picodvi (the RP2350's modes,
# pins and buffer layout; the page's DVI monitor scans it out; the host plays the sound).  A board whose DVI port is in
# its pins (DEFAULT_DVI_BUS_*: the Fruit Jam) starts its display at boot with CircuitPython's own picodvi_autoconstruct
# (ports/raspberrypi/common-hal/picodvi/__init__.c, as it is), board.DISPLAY.
ifneq ($(filter picodvi,$(WASM_MODULES_ON)),)
CIRCUITPY_PICODVI_AUDIOOUT := $(if $(filter 1,$(WASM_AUDIO_C)),1,0)
CFLAGS += -DCIRCUITPY_PICODVI=1 -DCIRCUITPY_PICODVI_AUDIOOUT=$(CIRCUITPY_PICODVI_AUDIOOUT) -Ishims/picodvi
SRC_C += ports/raspberrypi/bindings/picodvi/__init__.c ports/raspberrypi/bindings/picodvi/Framebuffer.c common-hal/picodvi/Framebuffer.c \
	ports/raspberrypi/bindings/picodvi/AudioOut.c $(if $(filter 1,$(CIRCUITPY_PICODVI_AUDIOOUT)),common-hal/picodvi/AudioOut.c) \
	ports/raspberrypi/common-hal/picodvi/__init__.c
endif

# espidf (CircuitPython's own binding, ports/espressif/bindings/espidf), built on request (WASM_MODULES_ON) for the
# ESP32 boards, over shims/espidf (the IDF's headers it includes), the port's own common-hal/espidf (the board's PSRAM,
# the ESP port's errors) and port/espidf.c (the heap figures: the board's pool and internal RAM, with the board's
# measured figures in its mpconfigboard.h; NVS: none).
ifneq ($(filter espidf,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_ESPIDF=1 -Ishims/espidf -DWASM_ESP_PSRAM_SIZE=$(or $(WASM_ESP_PSRAM_SIZE),0)
SRC_C += ports/espressif/bindings/espidf/__init__.c common-hal/espidf/__init__.c port/espidf.c
endif

# imagecapture (CircuitPython's own binding and shared module, its continuous capture's weak defaults raising, as on
# the RP2), built on request (WASM_MODULES_ON) for the RP2 boards, over the port's own common-hal/imagecapture (the
# RP2's pin rules; a camera part on the data pins gives the frame).
ifneq ($(filter imagecapture,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_IMAGECAPTURE=1
SRC_C += shared-bindings/imagecapture/__init__.c shared-bindings/imagecapture/ParallelImageCapture.c \
	shared-module/imagecapture/ParallelImageCapture.c common-hal/imagecapture/ParallelImageCapture.c
endif

# sharpdisplay (CircuitPython's own binding and shared module: a Sharp Memory LCD's framebuffer, sent over busio.SPI),
# built on request (WASM_MODULES_ON) for the boards whose real firmware has it; js/devices/sharp_memory.mjs is the panel.
ifneq ($(filter sharpdisplay,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_SHARPDISPLAY=1
SRC_C += shared-bindings/sharpdisplay/__init__.c shared-bindings/sharpdisplay/SharpMemoryFramebuffer.c \
	shared-module/sharpdisplay/__init__.c shared-module/sharpdisplay/SharpMemoryFramebuffer.c
endif


# rgbmatrix (CircuitPython's own binding and shared module over Protomatter's real core, lib/protomatter/src/core.c,
# with the simulator's architecture layer force-included there only: shims/protomatter/wasm_arch.h), built on request
# (WASM_MODULES_ON) for the boards whose firmware has it; the port's timer hooks point the HUB75 panel part at the
# framebuffer.  Protomatter is a submodule: make submodules fetches it.
ifneq ($(filter rgbmatrix,$(WASM_MODULES_ON)),)
GIT_SUBMODULES += lib/protomatter
CFLAGS += -DCIRCUITPY_RGBMATRIX=1
SRC_C += shared-bindings/rgbmatrix/__init__.c shared-bindings/rgbmatrix/RGBMatrix.c shared-bindings/rgbmatrix/RowAddressMode.c \
	shared-module/rgbmatrix/__init__.c shared-module/rgbmatrix/RGBMatrix.c common-hal/rgbmatrix/RGBMatrix.c
# (Protomatter's core.c out of the QSTR scan, which preprocesses with the board's flags only: a board's chip macros,
# samd's SAM_D5X_E5X, took it into Protomatter's own SAMD layer there; the PyPortal failed to build at 413.)
SRC_C_NO_QSTR += lib/protomatter/src/core.c
# (No chip's own layer in core.c: the layer #undef's the chip macros, as samd's SAM_D5X_E5X made Protomatter take its
# samd-common.h; the PyPortal failed to build in the verification at 413.)
# (And CircuitPython's allocator, as py/circuitpy_defns.mk gives core.o: Protomatter's buffers from port_malloc(x, true),
# not the C library's malloc, which core.c falls back to without it: found by the link audit, 2026-11-29.  After the
# layer, so its #undef of CONFIG_IDF_TARGET_ESP32S2 takes the MagTag to the port_malloc branch too, which on the real
# Espressif port is heap_caps_malloc(x, MALLOC_CAP_8BIT | MALLOC_CAP_DMA), the ESP32 branch's own call.)
# (Named, so the settings stamp covers them, as BOARD_FLOAT_FLAGS: the Makefile adds them to its text, and makes core.o
# depend on the stamp file, CONFIG_STAMP not being defined yet here, where a rule's prerequisites are read at once.)
PROTOMATTER_CFLAGS := -include shims/protomatter/wasm_arch.h -include shared-module/rgbmatrix/allocator.h \
	-Ilib/protomatter/src -I../../lib/protomatter/src
$(BUILD)/lib/protomatter/src/core.o: CFLAGS += $(PROTOMATTER_CFLAGS)
LDFLAGS += -Wl,--wrap=_PM_swapbuffer_maybe       # (common-hal/rgbmatrix: the row interrupt's swap, done at once)
endif

# The USB host stack (CircuitPython's usb.core and USB keyboard workflow over the simulator's TinyUSB host layer,
# port/usb_host_sim.c; TinyUSB's headers, lib/tinyusb, for its types), for usb_host or max3421e, as the real firmware
# has them with either; the USB devices are parts (js/devices/usb_devices.mjs).  TinyUSB is a submodule.
ifneq ($(filter usb_host max3421e,$(WASM_MODULES_ON)),)
GIT_SUBMODULES += lib/tinyusb
CFLAGS += -DCIRCUITPY_USB_CORE=1 -DCIRCUITPY_USB_KEYBOARD_WORKFLOW=1 -Ishims/usbhost -I../../lib/tinyusb/src
SRC_C += shared-bindings/usb/__init__.c shared-bindings/usb/core/__init__.c shared-bindings/usb/core/Device.c \
	shared-bindings/usb/util/__init__.c shared-module/usb/__init__.c shared-module/usb/core/__init__.c shared-module/usb/core/Device.c \
	shared-module/usb/util/__init__.c shared-module/usb/utf16le.c port/usb_host_sim.c supervisor/shared/usb/host_keyboard.c
# (serial.c reads the workflow's characters into the console; it includes supervisor/usb.h, their declarations, only
# with CIRCUITPY_TINYUSB, which the simulator hasn't (no TinyUSB device stack): included for that file.)
$(BUILD)/supervisor/shared/serial.o: CFLAGS += -include supervisor/usb.h
endif

# floppyio (floppy drives: CircuitPython's binding and shared module, mfm_readinto from lib/adafruit_floppy), over the
# port's flux_readinto (common-hal/floppyio) and the drive model (js/devices/floppy_drive.mjs); the sample rate the chip's
# port uses; on SAMD the shared loop's behaviour (WASM_FLOPPYIO_SHARED_LOOP).
# sdioio (CircuitPython's own binding, shared-bindings/sdioio), built on request (WASM_MODULES_ON) for the RP2350
# boards whose real firmware has it (the Fruit Jam), over the port's own common-hal/sdioio: the RP2's PIO SDIO
# driver's rules, on the simulated SD card (port/sim_card.c).
ifneq ($(filter sdioio,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_SDIOIO=1
SRC_C += shared-bindings/sdioio/__init__.c shared-bindings/sdioio/SDCard.c common-hal/sdioio/__init__.c common-hal/sdioio/SDCard.c
endif

ifneq ($(filter floppyio,$(WASM_MODULES_ON)),)
GIT_SUBMODULES += lib/adafruit_floppy
CFLAGS += -DCIRCUITPY_FLOPPYIO=1
ifneq ($(filter samd%,$(WASM_CHIP)),)
CFLAGS += -DFLOPPYIO_SAMPLERATE=14666667 -DWASM_FLOPPYIO_SHARED_LOOP=1
else
CFLAGS += -DFLOPPYIO_SAMPLERATE=24000000
endif
SRC_C += shared-bindings/floppyio/__init__.c shared-module/floppyio/__init__.c common-hal/floppyio/__init__.c
endif

# usb_audio (the board as a USB microphone or speaker: CircuitPython's binding and shared module, as the real firmware
# has them on the nRF52840 and RP2 boards), over port/usb_audio_sim.c (the TinyUSB device audio functions it calls, over
# TinyUSB's own FIFO; the host computer is the page or a test, bus.usbAudio) and CircuitPython's audio settings
# (shims/usbhost/tusb_config.h).
ifneq ($(filter usb_audio,$(WASM_MODULES_ON)),)
GIT_SUBMODULES += lib/tinyusb
CFLAGS += -DCIRCUITPY_USB_AUDIO=1 -Ishims/usbhost -I../../lib/tinyusb/src
SRC_C += shared-bindings/usb_audio/__init__.c shared-bindings/usb_audio/USBMicrophone.c shared-bindings/usb_audio/USBSpeaker.c \
	shared-module/usb_audio/__init__.c shared-module/usb_audio/USBMicrophone.c shared-module/usb_audio/USBSpeaker.c \
	port/usb_audio_sim.c
WASM_USB_DEVICE_SIM = 1
SRC_MOD += lib/tinyusb/src/common/tusb_fifo.c
endif

# _eve (Bridgetek EVE graphics chips, FT8xx/BT8xx: CircuitPython's binding and shared module, as they are).  It encodes
# display-list and co-processor commands and hands the bytes to a registered object's write(); it touches no hardware, so
# nothing of the simulator's sits under it.
ifneq ($(filter _eve,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY__EVE=1
SRC_C += shared-bindings/_eve/__init__.c shared-module/_eve/__init__.c
endif

# usb_video (the board as a USB webcam: CircuitPython's binding and shared module, as the real firmware has them on the
# RP2 boards), over port/usb_video_sim.c and the shared device layer (port/usb_device_sim.c), with supervisor/supervisor.mk's
# video settings (bulk streaming); the host computer is the page or a test, bus.usbVideoHost().
ifneq ($(filter usb_video,$(WASM_MODULES_ON)),)
GIT_SUBMODULES += lib/tinyusb
CFLAGS += -DCIRCUITPY_USB_VIDEO=1 -Ishims/usbhost -I../../lib/tinyusb/src \
	-DCFG_TUD_VIDEO=1 -DCFG_TUD_VIDEO_STREAMING=1 -DCFG_TUD_VIDEO_STREAMING_EP_BUFSIZE=256 -DCFG_TUD_VIDEO_STREAMING_BULK=1
SRC_C += shared-bindings/usb_video/__init__.c shared-bindings/usb_video/USBFramebuffer.c \
	shared-module/usb_video/__init__.c shared-module/usb_video/USBFramebuffer.c port/usb_video_sim.c
WASM_USB_DEVICE_SIM = 1
endif

# usb_host (usb_host.Port: PIO USB on the RP2 boards), over the stack above and the port's Port (the RP2's rules).
# Isochronous IN transfers come in records (CIRCUITPY_USB_HOST_ISO_RECORDS, ports/raspberrypi/mpconfigport.h), into a
# ring only a board built with PIO_USB_HOST_ISOCHRONOUS has (the Fruit Jam's mpconfigboard.mk).
ifneq ($(filter usb_host,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_USB_HOST=1 -DCIRCUITPY_USB_HOST_ISO_RECORDS=1
SRC_C += shared-bindings/usb_host/__init__.c shared-bindings/usb_host/Port.c common-hal/usb_host/Port.c
endif

# usb_host_audio (USB microphones on the host port: CircuitPython's binding and shared module, over the simulated
# host's isochronous ring) and usb_host_bulk (bulk IN streams: CircuitPython's binding over the port's InStream, as the
# RP2's on Pico-PIO-USB's bulk stream), built on request for the boards whose real firmware has them (the Fruit Jam's
# CIRCUITPY_USB_HOST_AUDIO and CIRCUITPY_USB_HOST_BULK).
ifneq ($(filter usb_host_audio,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_USB_HOST_AUDIO=1
SRC_C += shared-bindings/usb_host_audio/__init__.c shared-bindings/usb_host_audio/USBIn.c \
	shared-module/usb_host_audio/__init__.c shared-module/usb_host_audio/USBIn.c
endif
ifneq ($(filter usb_host_bulk,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_USB_HOST_BULK=1
SRC_C += shared-bindings/usb_host_bulk/__init__.c shared-bindings/usb_host_bulk/InStream.c \
	common-hal/usb_host_bulk/__init__.c common-hal/usb_host_bulk/InStream.c
endif

# max3421e (a MAX3421E USB host chip on SPI: CircuitPython's binding and shared module), over the stack above; the
# port's per-port functions (common-hal/max3421e: no interrupt line to wire).
ifneq ($(filter max3421e,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_MAX3421E=1
SRC_C += shared-bindings/max3421e/__init__.c shared-bindings/max3421e/Max3421E.c shared-module/max3421e/__init__.c \
	shared-module/max3421e/Max3421E.c common-hal/max3421e/Max3421E.c
endif

# espcamera (CircuitPython's binding, ports/espressif/bindings/espcamera, and the ESP port's own chip layer,
# ports/espressif/common-hal/espcamera, compiled as they are) over the simulator's esp32-camera driver API
# (port/esp_camera_sim.c) and the driver's own sensor.c (its sensors and resolutions); the driver's public headers,
# with stand-ins first for what they include from ESP-IDF (shims/espcamera).  The camera is the OV5640 part.
ifneq ($(filter espcamera,$(WASM_MODULES_ON)),)
GIT_SUBMODULES += ports/espressif/esp-camera
CFLAGS += -DCIRCUITPY_ESPCAMERA=1 -Ishims/espcamera -I../espressif/esp-camera/driver/include -I../espressif/esp-camera/conversions/include
SRC_C += ports/espressif/bindings/espcamera/__init__.c ports/espressif/bindings/espcamera/Camera.c \
	ports/espressif/common-hal/espcamera/Camera.c ports/espressif/esp-camera/driver/sensor.c port/esp_camera_sim.c
endif

# canio (CircuitPython's shared binding and module, and the ESP port's own chip layer, ports/espressif/common-hal/canio,
# compiled as they are) over the simulator's ESP-IDF TWAI driver (port/twai_sim.c; stand-in headers with ESP-IDF's
# definitions, shims/twai) and the session's CAN bus (js/devices/can_bus.mjs).
ifneq ($(filter canio,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_CANIO=1 -Ishims/twai
SRC_C += shared-bindings/canio/__init__.c shared-bindings/canio/CAN.c shared-bindings/canio/Listener.c \
	shared-bindings/canio/Match.c shared-bindings/canio/Message.c shared-bindings/canio/RemoteTransmissionRequest.c \
	shared-module/canio/Match.c shared-module/canio/Message.c shared-module/canio/RemoteTransmissionRequest.c \
	ports/espressif/common-hal/canio/__init__.c ports/espressif/common-hal/canio/CAN.c \
	ports/espressif/common-hal/canio/Listener.c port/twai_sim.c
endif

# espnow (CircuitPython's binding, ports/espressif/bindings/espnow, and the ESP port's own chip layer,
# ports/espressif/common-hal/espnow, compiled as they are) over the simulator's ESP-NOW (port/espnow_sim.c; ESP-IDF's
# esp_now.h unchanged and the Wi-Fi types it needs, with stand-ins for what Wi-Fi's C side would give, shims/espnow).
ifneq ($(filter espnow,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_ESPNOW=1 -Ishims/espnow
SRC_C += ports/espressif/bindings/espnow/__init__.c ports/espressif/bindings/espnow/ESPNow.c \
	ports/espressif/bindings/espnow/ESPNowPacket.c ports/espressif/bindings/espnow/Peer.c ports/espressif/bindings/espnow/Peers.c \
	ports/espressif/common-hal/espnow/__init__.c ports/espressif/common-hal/espnow/ESPNow.c port/espnow_sim.c
endif

# espulp (CircuitPython's binding, ports/espressif/bindings/espulp, and the ESP port's own chip layer,
# ports/espressif/common-hal/espulp, compiled as they are) over the simulator's ULP-RISC-V: the RV32IMC interpreter with
# PicoRV32's interrupt extension (port/rv32_core.c, checked by sim_tests/riscv's riscv-tests run), the co-processor's
# world (port/ulp_sim.c: RTC slow memory, its registers, RTC GPIO, halt and the wake-up timer, waking the main CPU) and
# the main CPU's side (port/espulp_sim.c); stand-ins for the ESP-IDF headers the chip layer includes (shims/espulp:
# its register macros go to the one register model both CPUs share).  RISC-V only for now (the FSM one later).
ifneq ($(filter espulp,$(WASM_MODULES_ON)),)
# (The MagTag's build configuration on the command line, as sdkconfig.h gives every file on the ESP port: the target,
# by which the chip layer picks its chip's ulp.h before including anything, and CircuitPython's S2 ULP settings, which
# ULP.c and ULPAlarm.c both test: both co-processors, 8144 bytes reserved.)
CFLAGS += -DCIRCUITPY_ESPULP=1 -DCONFIG_IDF_TARGET_ESP32S2=1 -DCONFIG_ULP_COPROC_ENABLED=1 -DCONFIG_ULP_COPROC_TYPE_RISCV=1 -DCONFIG_ULP_COPROC_TYPE_FSM=1 \
	-DCONFIG_ULP_COPROC_RESERVE_MEM=8144 -DCONFIG_ESP32S2_ULP_COPROC_RESERVE_MEM=8144 -Ishims/espulp
SRC_C += ports/espressif/bindings/espulp/__init__.c ports/espressif/bindings/espulp/Architecture.c \
	ports/espressif/bindings/espulp/ULP.c ports/espressif/bindings/espulp/ULPAlarm.c \
	ports/espressif/common-hal/espulp/__init__.c ports/espressif/common-hal/espulp/ULP.c \
	ports/espressif/common-hal/espulp/ULPAlarm.c port/rv32_core.c port/ulp_fsm_core.c port/ulp_sim.c port/espulp_sim.c
endif

# memorymap on the MagTag (CircuitPython's binding, shared-bindings/memorymap) over the port's AddressRange with the ESP
# port's rules (common-hal/memorymap: the S2's RTC slow memory, shared with the ULP co-processor; RTC fast memory; the
# RTC registers, the model espulp and the co-processor share).  It needs espulp's co-processor (port/ulp_sim.c).
ifneq ($(filter memorymap,$(WASM_MODULES_ON)),)
CFLAGS += -DCIRCUITPY_MEMORYMAP=1
SRC_C += shared-bindings/memorymap/__init__.c shared-bindings/memorymap/AddressRange.c
# (the chip's rules: RP2's and the nRF's, mirrored, with their GPIO registers; otherwise the MagTag's ESP32-S2 RTC memory
# and registers, as before: the MagTag's chip, esp32s2)
ifneq ($(filter rp2%,$(WASM_CHIP)),)
SRC_C += common-hal/memorymap/AddressRange_rp2.c common-hal/memorymap/sim_memory.c
ifneq ($(filter rp2350%,$(WASM_CHIP)),)
CFLAGS += -DWASM_MEMORYMAP_RP2350=1
endif
else ifneq ($(filter nrf52840%,$(WASM_CHIP)),)
SRC_C += common-hal/memorymap/AddressRange_nrf.c common-hal/memorymap/sim_memory.c
else
SRC_C += common-hal/memorymap/AddressRange.c
endif
endif
