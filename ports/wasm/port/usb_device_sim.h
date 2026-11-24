// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The board's shared USB device side (port/usb_device_sim.c) and what each class gives it (port/usb_audio_sim.c).
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

bool wasm_usb_device_enumerated(void);
bool wasm_usb_device_take_task(void);           // usb_background_schedule was called since the last take
const char *wasm_usb_interface_string(uint8_t index);
void wasm_usb_device_vm_start(bool after_boot);
void wasm_usb_device_boot_done(void);
void wasm_usb_device_reset(void);
void wasm_usb_device_host_step(void);

// usb_audio (port/usb_audio_sim.c)
void wasm_usb_audio_found(const uint8_t *desc, size_t len);     // its interfaces, from the configuration
void wasm_usb_audio_vm_start(void);
void wasm_usb_audio_reset(void);
void wasm_usb_audio_host_step(void);

// usb_video (port/usb_video_sim.c)
void wasm_usb_video_found(const uint8_t *desc, size_t len);
void wasm_usb_video_reset(void);
void wasm_usb_video_host_step(void);

// usb_hid (port/usb_hid_sim.c)
void wasm_usb_hid_found(const uint8_t *desc, size_t len);
void wasm_usb_hid_reset(void);
void wasm_usb_hid_host_step(void);

// usb_midi (port/usb_midi_sim.c)
void wasm_usb_midi_found(const uint8_t *desc, size_t len);
void wasm_usb_midi_reset(void);
void wasm_usb_midi_host_step(void);

// usb_cdc (port/usb_cdc_sim.c)
void wasm_usb_cdc_reset(void);
void wasm_usb_cdc_host_step(void);
