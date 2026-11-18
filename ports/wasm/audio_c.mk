# This file is part of the CircuitPython project: https://circuitpython.org
# SPDX-License-Identifier: MIT
#
# CircuitPython's own audio, for a board with WASM_AUDIO_C = 1 (read by the Makefile after the board's settings,
# for every variant): audiocore, and what the board's real firmware has besides, as its mpconfigboard.mk lists it:
#   WASM_AUDIO_MODULES  audiomixer audiomp3 (its own MP3 decoder, lib/mp3)
#   WASM_AUDIO_OUTS     audiopwmio audioio audiobusio (the outputs' chip layers: common-hal; their samples pulled
#                       by the port's audio "DMA", port/audio_stream.c, and played by the host)
#   WASM_AUDIO_BUSIO    i2sout pdmin (audiobusio's halves; both unless the board says)
# The sources as py/circuitpy_defns.mk builds them.
ifeq ($(WASM_AUDIO_C),1)
WASM_AUDIO_BUSIO ?= i2sout pdmin
CFLAGS += -DWASM_AUDIO_C=1 -DCIRCUITPY_AUDIOCORE=1
SRC_C += port/audio_stream.c \
	shared-bindings/audiocore/__init__.c shared-bindings/audiocore/RawSample.c shared-bindings/audiocore/WaveFile.c \
	shared-module/audiocore/__init__.c shared-module/audiocore/RawSample.c shared-module/audiocore/WaveFile.c
ifneq ($(filter audiomixer,$(WASM_AUDIO_MODULES)),)
CFLAGS += -DCIRCUITPY_AUDIOMIXER=1
SRC_C += shared-bindings/audiomixer/__init__.c shared-bindings/audiomixer/Mixer.c shared-bindings/audiomixer/MixerVoice.c \
	shared-module/audiomixer/__init__.c shared-module/audiomixer/Mixer.c shared-module/audiomixer/MixerVoice.c
endif
ifneq ($(filter audiomp3,$(WASM_AUDIO_MODULES)),)
GIT_SUBMODULES += lib/mp3
CFLAGS += -DCIRCUITPY_AUDIOMP3=1 -DMP3DEC_GENERIC        # (lib/mp3's portable C: it picks code by processor, and WebAssembly is none it knows)
SRC_C += shared-bindings/audiomp3/__init__.c shared-bindings/audiomp3/MP3Decoder.c shared-module/audiomp3/__init__.c shared-module/audiomp3/MP3Decoder.c
SRC_MOD += lib/mp3/src/bitstream.c lib/mp3/src/buffers.c lib/mp3/src/dct32.c lib/mp3/src/dequant.c lib/mp3/src/dqchan.c lib/mp3/src/huffman.c lib/mp3/src/hufftabs.c lib/mp3/src/imdct.c lib/mp3/src/mp3dec.c lib/mp3/src/mp3tabs.c lib/mp3/src/polyphase.c lib/mp3/src/scalfact.c lib/mp3/src/stproc.c lib/mp3/src/subband.c lib/mp3/src/trigtabs.c
$(BUILD)/shared-module/audiomp3/MP3Decoder.o: CFLAGS += -include errno.h   # (it uses EINVAL; ARM toolchains include errno.h through other headers, WASI's doesn't)
$(BUILD)/lib/mp3/src/buffers.o: CFLAGS += -include "shared-module/audiomp3/__init__.h" -D'MPDEC_ALLOCATOR(x)=mp3_alloc(x)' -D'MPDEC_FREE(x)=mp3_free(x)' -fwrapv
endif
ifneq ($(filter audiopwmio,$(WASM_AUDIO_OUTS)),)
CFLAGS += -DCIRCUITPY_AUDIOPWMIO=1
SRC_C += shared-bindings/audiopwmio/__init__.c shared-bindings/audiopwmio/PWMAudioOut.c common-hal/audiopwmio/PWMAudioOut.c
endif
ifneq ($(filter audioio,$(WASM_AUDIO_OUTS)),)
CFLAGS += -DCIRCUITPY_AUDIOIO=1
SRC_C += shared-bindings/audioio/__init__.c shared-bindings/audioio/AudioOut.c common-hal/audioio/AudioOut.c
endif
ifneq ($(filter audiobusio,$(WASM_AUDIO_OUTS)),)
CFLAGS += -DCIRCUITPY_AUDIOBUSIO=1 -DCIRCUITPY_AUDIOBUSIO_I2SOUT=$(if $(filter i2sout,$(WASM_AUDIO_BUSIO)),1,0) -DCIRCUITPY_AUDIOBUSIO_PDMIN=$(if $(filter pdmin,$(WASM_AUDIO_BUSIO)),1,0)
SRC_C += shared-bindings/audiobusio/__init__.c shared-bindings/audiobusio/I2SOut.c shared-bindings/audiobusio/PDMIn.c \
	common-hal/audiobusio/I2SOut.c common-hal/audiobusio/PDMIn.c
endif
endif
