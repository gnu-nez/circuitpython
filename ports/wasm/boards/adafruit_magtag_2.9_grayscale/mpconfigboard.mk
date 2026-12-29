# Adafruit MagTag 2.9" Grayscale, simulated.  Build with:
#   make VARIANT=browser BOARD=adafruit_magtag_2.9_grayscale

# The ESP32-S2's pins (chips/esp32s2: GPIO0-21, 26-46; USB, PSRAM and flash pins kept in use, as CircuitPython does)
WASM_CHIP = esp32s2
# The real board's USB IDs (its mpconfigboard.mk): the web workflow's creator and creation IDs.
USB_VID = 0x239A
USB_PID = 0x80E6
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
WASM_MODULES_ON = frequencyio ps2io espidf sharpdisplay rgbmatrix max3421e espcamera canio espnow espulp memorymap _eve usb_hid usb_midi usb_cdc hmac hardwarekey cryptography wifi web_workflow
# CircuitPython's own audio, as this board's real firmware has it (audio_c.mk).
WASM_AUDIO_C = 1
WASM_AUDIO_MODULES = audiomixer audiomp3 synthio audiofilewriter audioi2sin
WASM_AUDIO_OUTS = audioio audiobusio audiopwmio
WASM_AUDIO_BUSIO = i2sout
# The MagTag's ESP32-S2 module has 2 MB of PSRAM (CircuitPython's CIRCUITPY_ESP_PSRAM_SIZE = 2MB): espidf.get_total_psram().
WASM_ESP_PSRAM_SIZE = 2097152
# microcontroller.internal_memory: the heap is in PSRAM, so allocations in its block come from internal RAM, up to what
# the firmware leaves free less the IDF's 64 KB.  116 KB free, from a real MagTag running 11.0.1 (2026-12-23): the
# largest bytearray it made inside `with microcontroller.internal_memory:` at the start of code.py, in 1 KB steps down
# from 256 KB, was 34816 bytes, and 116 KB is in the range that gives the same in a build that collects as a board
# does (SPILL_POINTERS=1).  The usual build finds less with that search (gccollect.c).
CIRCUITPY_INTERNAL_MEMORY = 1
WASM_INTERNAL_RAM_FREE = 118784

# usb_midi not enabled by default, as the real MagTag: the ESP32-S2 has fewer than 8 USB endpoint pairs
# (py/circuitpy_mpconfig.mk: CIRCUITPY_USB_MIDI_ENABLED_DEFAULT ?= USB_NUM_ENDPOINT_PAIRS_8_OR_GREATER); boot.py enables it.
WASM_USB_MIDI_ENABLED_DEFAULT = 0
