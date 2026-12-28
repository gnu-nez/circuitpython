# Adafruit Fruit Jam (RP2350B, 8 MB PSRAM, DVI out, USB host, an ESP32-C6 co-processor), simulated.
# Build with: make VARIANT=browser BOARD=adafruit_fruit_jam
ifneq ($(VARIANT),browser)
$(error The Fruit Jam needs the browser variant (displayio, picodvi, as the RP2350 build has): add VARIANT=browser)
endif
WASM_CHIP = rp2350
WASM_CHIP_PACKAGE = B
# The real board's USB IDs (its mpconfigboard.mk): the web workflow's creator and creation IDs.
USB_VID = 0x239A
USB_PID = 0x816C
FROZEN_MANIFEST = $(BOARD_DIR)/manifest.py

# The heap is in the 8 MB PSRAM and DMA-capable buffers (the DVI framebuffer) in internal RAM, as ports/raspberrypi's
# port_malloc has them (port/rp2_psram_heap.c).
WASM_RP2_PSRAM_SIZE = 8388608

# microcontroller.internal_memory: its areas come from internal RAM (port_malloc's DMA-capable pool).
CIRCUITPY_INTERNAL_MEMORY = 1

# CircuitPython's own audio, as this board's real firmware has it (audio_c.mk).
WASM_AUDIO_C = 1
WASM_AUDIO_MODULES = audiomixer audiomp3 synthio audiodelays audiofilters audiofreeverb audiospeed audiotap audiofilewriter audioi2sin
WASM_AUDIO_OUTS = audiopwmio audiobusio
WASM_MODULES_ON = picodvi imagecapture sharpdisplay rgbmatrix usb_host usb_audio floppyio memorymap usb_video usb_hid usb_midi usb_cdc async_spi picogame sdioio airlift web_workflow usb_host_audio usb_host_bulk

# picogame as the real board builds it (CIRCUITPY_PICOGAME_FRAMEBUFFER, CIRCUITPY_PICOGAME3D): the RAM framebuffer
# target over picodvi's scanout buffer, and picogame3d in float (the RP2350's Cortex-M33 has an FPU).
WASM_PICOGAME_FRAMEBUFFER = 1
WASM_PICOGAME3D = 1
WASM_PICOGAME3D_FLOAT = 1

# USB host as the real board has it: isochronous IN (PIO_USB_HOST_ISOCHRONOUS: the ring under usb_host_audio's
# microphones), usb_host_bulk (CIRCUITPY_USB_HOST_BULK) and usb_host_audio (CIRCUITPY_USB_HOST_AUDIO), in
# WASM_MODULES_ON above.
CFLAGS += -DPIO_USB_HOST_ISOCHRONOUS=1
