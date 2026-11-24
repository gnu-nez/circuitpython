# Adafruit Circuit Playground Bluefruit (nRF52840), simulated.
# Build with: make VARIANT=browser BOARD=circuitplayground_bluefruit
ifneq ($(VARIANT),browser)
$(error The Circuit Playground Bluefruit needs the browser variant (displayio, as the nRF52840 build has): add VARIANT=browser)
endif
WASM_CHIP = nrf52840
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py

# The display modules the real nRF52840 firmware has (the TFT Gizmo and
# e-paper: fourwire, busdisplay, epaperdisplay), as the PyPortal and MagTag
# add them.

# The full-build modules this board's real firmware hasn't (tools/compare_modules.sh; the browser variant
# builds the rest).
WASM_MODULES_OFF = bitops qrio analogbufio i2ctarget
# CircuitPython's own audio, as this board's real firmware has it (audio_c.mk).
WASM_AUDIO_C = 1
WASM_AUDIO_MODULES = audiomixer audiomp3 synthio
WASM_AUDIO_OUTS = audiopwmio audiobusio
WASM_MODULES_ON = sharpdisplay rgbmatrix usb_audio memorymap usb_hid usb_midi usb_cdc
