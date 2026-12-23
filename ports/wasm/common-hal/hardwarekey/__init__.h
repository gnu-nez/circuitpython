// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
#pragma once

#include "py/obj.h"
#include "shared-module/hardwarekey/HardwareKey.h"

// board.EFUSE_KEY0 to EFUSE_KEY5 loaded from the host's eFuse key blocks (js/devices/efuse.mjs), once per chip
// start, as ports/espressif's espressif_hardwarekey_init() reads them at boot.
void wasm_hardwarekey_init(void);
bool hardwarekey_efuse_slot_load(mp_int_t slot, hardwarekey_hardwarekey_obj_t *key);

// A slot's key, for the simulated Digital Signature peripheral: false if the slot holds no key of that purpose.
bool wasm_hardwarekey_efuse_key(mp_int_t slot, hardwarekey_purpose_t purpose, uint8_t key_out[32]);
