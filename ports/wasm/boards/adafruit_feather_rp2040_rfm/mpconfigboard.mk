# Adafruit Feather RP2040 RFM (RFM95 LoRa or RFM69 radio), simulated.
# Build with: make VARIANT=browser BOARD=adafruit_feather_rp2040_rfm
ifneq ($(VARIANT),browser)
$(error The Feather RP2040 RFM needs the browser variant (displayio, as the RP2040 build has): add VARIANT=browser)
endif
WASM_CHIP = rp2040
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py

# The display modules the real RP2040 firmware has (FeatherWings' TFTs and
# e-paper: fourwire, busdisplay, epaperdisplay), as the PyPortal and MagTag
# add them.

# CircuitPython's own audio, as this board's real firmware has it (audio_c.mk).
WASM_AUDIO_C = 1
WASM_AUDIO_MODULES = audiomixer audiomp3 synthio audiodelays audiofilters audiofreeverb audiospeed audiotap audiofilewriter audioi2sin
WASM_AUDIO_OUTS = audiopwmio audiobusio
WASM_MODULES_ON = imagecapture sharpdisplay rgbmatrix usb_host usb_audio floppyio memorymap usb_video usb_hid usb_midi usb_cdc async_spi