// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The ESP32-S2's six eFuse key blocks, as the host keeps them (js/devices/efuse.mjs: blank until a key is burned
// into one, through MCP's set_hardware_key).  The host answers the "efuse" channel with the slot's purpose (0 none,
// 1 HMAC_UP, 2 HMAC_DOWN_DIGITAL_SIGNATURE), whether it is read-protected, and its 32-byte key.  An HMAC_UP key is
// imported into PSA as a volatile HMAC-SHA256 key that can sign and verify but not be exported, where ESP-IDF's
// opaque driver imports a reference to the block; a Digital Signature key is only recorded, as ports/espressif
// does, until load_digital_signature_key() is given its ds_params.

#include <string.h>

#include "py/runtime.h"
#include "common-hal/hardwarekey/__init__.h"
#include "common-hal/hardwarekey/board.h"
#include "port/hw_imports.h"
#include "psa/crypto.h"

#define HMAC_KEY_BITS 256

// The slot's purpose (0 none, 1 HMAC_UP, 2 HMAC_DOWN_DIGITAL_SIGNATURE) and its key; -1 if the host has no eFuse.
static int efuse_read(mp_int_t slot, bool *read_protected, uint8_t key[32]) {
    uint8_t ask = (uint8_t)slot;
    uint8_t reply[2 + 32];
    int32_t n = hw_host_request("efuse", 5, &ask, 1, reply, sizeof(reply));
    if (n != (int32_t)sizeof(reply)) {
        return n < 0 ? -1 : 0;
    }
    *read_protected = reply[1] != 0;
    memcpy(key, reply + 2, 32);
    return reply[0];
}

bool wasm_hardwarekey_efuse_key(mp_int_t slot, hardwarekey_purpose_t purpose, uint8_t key_out[32]) {
    bool read_protected;
    int p = efuse_read(slot, &read_protected, key_out);
    return (purpose == HARDWAREKEY_PURPOSE_HMAC && p == 1) || (purpose == HARDWAREKEY_PURPOSE_DS && p == 2);
}

bool hardwarekey_efuse_slot_load(mp_int_t slot, hardwarekey_hardwarekey_obj_t *key) {
    key->key_slot = slot;
    key->key_id = 0;
    key->purpose = HARDWAREKEY_PURPOSE_UNUSED;
    key->exportable = false;
    bool read_protected = true;
    uint8_t material[32];
    int purpose = efuse_read(slot, &read_protected, material);
    if (purpose == 2) {
        key->purpose = HARDWAREKEY_PURPOSE_DS;
        key->exportable = !read_protected;
        return true;
    }
    if (purpose != 1 || psa_crypto_init() != PSA_SUCCESS) {
        return false;
    }
    psa_key_attributes_t attr = PSA_KEY_ATTRIBUTES_INIT;
    psa_set_key_type(&attr, PSA_KEY_TYPE_HMAC);
    psa_set_key_bits(&attr, HMAC_KEY_BITS);
    psa_set_key_algorithm(&attr, PSA_ALG_HMAC(PSA_ALG_SHA_256));
    psa_set_key_usage_flags(&attr, PSA_KEY_USAGE_SIGN_MESSAGE | PSA_KEY_USAGE_VERIFY_MESSAGE);
    psa_key_id_t key_id = 0;
    psa_status_t status = psa_import_key(&attr, material, sizeof(material), &key_id);
    memset(material, 0, sizeof(material));
    if (status != PSA_SUCCESS) {
        return false;
    }
    key->key_id = key_id;
    key->purpose = HARDWAREKEY_PURPOSE_HMAC;
    key->exportable = !read_protected;
    return true;
}
