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

# hashlib: CircuitPython's own (shared-bindings/hashlib: new("sha256" or "sha1"), update, digest, digest_size),
# as the boards whose firmware has it (the web workflow's) have it, over mbedtls 4.2.0's PSA hashing as
# py/circuitpy_defns.mk builds it for a board without ssl (CIRCUITPY_HASHLIB_MBEDTLS_ONLY: the port's ssl is a
# Python stand-in).  lib/mbedtls is a submodule, and its nested tf-psa-crypto and framework are fetched by name
# (scripts/build_from_scratch.sh does, as CircuitPython's tools/ci_fetch_deps.py does).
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
	-DTF_PSA_CRYPTO_CONFIG_FILE='"$(TOP)/lib/mbedtls_config/tf_psa_crypto_config_hashlib.h"'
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

# CircuitPython's own audio (a board opts in with WASM_AUDIO_C = 1 while the boards move from the Python stand-ins,
# modules/audio_sim): audiocore, audiomixer and audiomp3 (its own MP3 decoder, lib/mp3, as py/circuitpy_defns.mk
# builds it), and the outputs the board's real firmware has (WASM_AUDIO_OUTS: audiopwmio, audioio, audiobusio),
# their samples pulled by the port's audio "DMA" (port/audio_stream.c) and played by the host.
ifeq ($(WASM_AUDIO_C),1)
GIT_SUBMODULES += lib/mp3
CFLAGS += -DWASM_AUDIO_C=1 -DCIRCUITPY_AUDIOCORE=1 -DCIRCUITPY_AUDIOMIXER=1 -DCIRCUITPY_AUDIOMP3=1
CFLAGS += -DMP3DEC_GENERIC        # (lib/mp3's portable C: it picks code by processor, and WebAssembly is none it knows)
SRC_C += port/audio_stream.c \
	shared-bindings/audiocore/__init__.c shared-bindings/audiocore/RawSample.c shared-bindings/audiocore/WaveFile.c \
	shared-module/audiocore/__init__.c shared-module/audiocore/RawSample.c shared-module/audiocore/WaveFile.c \
	shared-bindings/audiomixer/__init__.c shared-bindings/audiomixer/Mixer.c shared-bindings/audiomixer/MixerVoice.c \
	shared-module/audiomixer/__init__.c shared-module/audiomixer/Mixer.c shared-module/audiomixer/MixerVoice.c \
	shared-bindings/audiomp3/__init__.c shared-bindings/audiomp3/MP3Decoder.c \
	shared-module/audiomp3/__init__.c shared-module/audiomp3/MP3Decoder.c
SRC_MOD += lib/mp3/src/bitstream.c lib/mp3/src/buffers.c lib/mp3/src/dct32.c lib/mp3/src/dequant.c lib/mp3/src/dqchan.c lib/mp3/src/huffman.c lib/mp3/src/hufftabs.c lib/mp3/src/imdct.c lib/mp3/src/mp3dec.c lib/mp3/src/mp3tabs.c lib/mp3/src/polyphase.c lib/mp3/src/scalfact.c lib/mp3/src/stproc.c lib/mp3/src/subband.c lib/mp3/src/trigtabs.c
$(BUILD)/shared-module/audiomp3/MP3Decoder.o: CFLAGS += -include errno.h   # (it uses EINVAL; ARM toolchains include errno.h through other headers, WASI's doesn't)
$(BUILD)/lib/mp3/src/buffers.o: CFLAGS += -include "shared-module/audiomp3/__init__.h" -D'MPDEC_ALLOCATOR(x)=mp3_alloc(x)' -D'MPDEC_FREE(x)=mp3_free(x)' -fwrapv
ifneq ($(filter audiopwmio,$(WASM_AUDIO_OUTS)),)
CFLAGS += -DCIRCUITPY_AUDIOPWMIO=1
SRC_C += shared-bindings/audiopwmio/__init__.c shared-bindings/audiopwmio/PWMAudioOut.c common-hal/audiopwmio/PWMAudioOut.c
endif
ifneq ($(filter audioio,$(WASM_AUDIO_OUTS)),)
CFLAGS += -DCIRCUITPY_AUDIOIO=1
SRC_C += shared-bindings/audioio/__init__.c shared-bindings/audioio/AudioOut.c common-hal/audioio/AudioOut.c
endif
ifneq ($(filter audiobusio,$(WASM_AUDIO_OUTS)),)
CFLAGS += -DCIRCUITPY_AUDIOBUSIO=1 -DCIRCUITPY_AUDIOBUSIO_I2SOUT=1 -DCIRCUITPY_AUDIOBUSIO_PDMIN=1
SRC_C += shared-bindings/audiobusio/__init__.c shared-bindings/audiobusio/I2SOut.c shared-bindings/audiobusio/PDMIn.c \
	common-hal/audiobusio/I2SOut.c common-hal/audiobusio/PDMIn.c
endif
endif
