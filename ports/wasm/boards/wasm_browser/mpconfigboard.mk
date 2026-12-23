# This file is part of the CircuitPython project: https://circuitpython.org
# SPDX-License-Identifier: MIT
#
# The generic browser board: the port's test build, no real board.

# CircuitPython's own audio, all of it, and its test functions (audiocore.get_buffer, reset_buffer:
# CIRCUITPY_AUDIOCORE_DEBUG), as CircuitPython's Unix coverage build has them for its own audio tests
# (tests/circuitpython: synthio, audiofilters, ...).  This board is no real board, so the debug functions
# are only here.
WASM_AUDIO_C = 1
WASM_AUDIO_MODULES = audiomixer audiomp3 synthio audiodelays audiofilters audiofreeverb audiospeed audiotap audiofilewriter audioi2sin
WASM_AUDIO_OUTS = audiopwmio audioio audiobusio
CFLAGS += -DCIRCUITPY_AUDIOCORE_DEBUG=1
# synthio's channels as the coverage build's (14: ports/unix/variants/coverage), so its tests' numbers compare
# (synthio mixes down by the channel count).
WASM_SYNTHIO_CHANNELS = 14
# hmac, for CircuitPython's own hmac test (sim_tests/upstream).
WASM_MODULES_ON = hmac
