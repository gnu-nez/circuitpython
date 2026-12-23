# Adafruit MagTag 2.9" Grayscale, simulated.  Build with:
#   make VARIANT=browser BOARD=adafruit_magtag_2.9_grayscale

# The ESP32-S2's pins (chips/esp32s2: GPIO0-21, 26-46; USB, PSRAM and flash pins kept in use, as CircuitPython does)
WASM_CHIP = esp32s2
ifneq ($(VARIANT),browser)
$(error The MagTag needs the browser variant (displayio): add VARIANT=browser)
endif


# (OnDiskBitmap comes with the browser variant.)

# Like the real board, freeze the LIS3DH driver (the accelerometer is on board).
GIT_SUBMODULES += frozen/Adafruit_CircuitPython_LIS3DH \
	frozen/Adafruit_CircuitPython_ConnectionManager \
	frozen/Adafruit_CircuitPython_Requests \
	frozen/Adafruit_CircuitPython_FakeRequests \
	frozen/Adafruit_CircuitPython_PortalBase
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py

# alarm.touch.TouchAlarm: the ESP32-S2 has touch alarms.
CIRCUITPY_ALARM_TOUCH = 1
# preserve_dios: the ESP32-S2 holds those outputs through deep sleep.
CIRCUITPY_ALARM_PRESERVE_DIOS = 1

# The full-build modules this board's real firmware hasn't (tools/compare_modules.sh; the browser variant
# builds the rest).
WASM_MODULES_OFF = bitops paralleldisplaybus i2ctarget
# frequencyio, as this board's real firmware has it (the browser variant builds it only on request).
WASM_MODULES_ON = frequencyio ps2io espidf sharpdisplay rgbmatrix max3421e espcamera canio espnow espulp memorymap _eve usb_hid usb_midi usb_cdc hmac hardwarekey cryptography
# CircuitPython's own audio, as this board's real firmware has it (audio_c.mk).
WASM_AUDIO_C = 1
WASM_AUDIO_MODULES = audiomixer audiomp3 synthio audiofilewriter audioi2sin
WASM_AUDIO_OUTS = audioio audiobusio audiopwmio
WASM_AUDIO_BUSIO = i2sout
# The MagTag's ESP32-S2 module has 2 MB of PSRAM (CircuitPython's CIRCUITPY_ESP_PSRAM_SIZE = 2MB): espidf.get_total_psram().
WASM_ESP_PSRAM_SIZE = 2097152
# microcontroller.internal_memory: the heap is in PSRAM, so allocations in its block come from internal RAM, up to what
# the firmware leaves free less the IDF's 64 KB.  128 KB free is an estimate until a real MagTag's is measured
# (espidf.heap_caps_get_free_size() at its REPL).
CIRCUITPY_INTERNAL_MEMORY = 1
WASM_INTERNAL_RAM_FREE = 131072

# usb_midi not enabled by default, as the real MagTag: the ESP32-S2 has fewer than 8 USB endpoint pairs
# (py/circuitpy_mpconfig.mk: CIRCUITPY_USB_MIDI_ENABLED_DEFAULT ?= USB_NUM_ENDPOINT_PAIRS_8_OR_GREATER); boot.py enables it.
WASM_USB_MIDI_ENABLED_DEFAULT = 0
