# Raspberry Pi Pico 2 (RP2350A), simulated: the Pico 2 W less its Wi-Fi chip.
# Build with: make VARIANT=browser BOARD=raspberry_pi_pico2
ifneq ($(VARIANT),browser)
$(error The Pico 2 needs the browser variant (displayio, as the RP2350 build has): add VARIANT=browser)
endif
WASM_CHIP = rp2350
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py

# The display modules the real Pico 2 firmware has: CircuitPython enables fourwire, busdisplay,
# epaperdisplay and i2cdisplaybus wherever displayio is on, and paralleldisplaybus in full builds
# (py/circuitpy_mpconfig.mk; the RP2 port changes none of them).

# onewireio, as the real firmware has it; the port's own OneWire.c does the bus's slots through the
# host (common-hal/onewireio), in place of shared-module's bit-banged one.

# microcontroller.internal_memory, as on the RP2350: the Pico 2's heap is in internal RAM, so its block changes nothing.
CIRCUITPY_INTERNAL_MEMORY = 1

# CircuitPython's own audio, as this board's real firmware has it (audio_c.mk).
WASM_AUDIO_C = 1
WASM_AUDIO_MODULES = audiomixer audiomp3 synthio audiodelays audiofilters audiofreeverb audiospeed audiotap audiofilewriter audioi2sin
WASM_AUDIO_OUTS = audiopwmio audiobusio
# The Pico 2 W's modules less cyw43 and hmac, as the real firmware has them (tools/compare_modules.sh raspberry_pi_pico2
# raspberrypi build-raspberry_pi_pico2-browser): no Wi-Fi chip, and CircuitPython turns hmac on only with ssl
# (py/circuitpy_mpconfig.mk's CIRCUITPY_HMAC), which comes with the network.
WASM_MODULES_ON = picodvi imagecapture sharpdisplay rgbmatrix usb_host usb_audio floppyio memorymap usb_video _eve usb_hid usb_midi usb_cdc async_spi picogame