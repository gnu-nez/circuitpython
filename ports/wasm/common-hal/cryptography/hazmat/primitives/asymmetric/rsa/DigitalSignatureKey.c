// This file is part of the CircuitPython project: https://circuitpython.org
// SPDX-License-Identifier: MIT
//
// The ESP32-S2's Digital Signature peripheral, simulated.  A Digital Signature eFuse key (HMAC_DOWN_DIGITAL_SIGNATURE)
// never leaves the chip: the peripheral derives an AES key from it, HMAC-SHA256(key, 32 bytes of 0xFF), decrypts the
// caller's ds_params (ESP-IDF's esp_ds_data_t: the RSA length, an IV, and the encrypted RSA private key) with
// AES-256-CBC, checks the plaintext's digest and padding, and computes X^Y mod M with the private exponent Y and
// modulus M it found there.  This does the same, step for step, with mbedtls in place of the peripheral, so
// ds_params made by Espressif's tools (esp_secure_cert_mgr's configure_ds.py) for a key burned through MCP work
// here as on the board.  The plaintext: Y, M and Rb (512 bytes each, little-endian), the SHA-256 of
// Y||M||Rb||M'||L||IV, M' and L (32 bits each), and 8 bytes of 0x08.
//
// sign() is RSASSA-PKCS1-v1_5 with SHA-256 and decrypt() RSAES-PKCS1-v1_5, as the peripheral's PSA driver gives
// them; OAEP needs a build with TLS 1.3, which the MagTag's isn't (ESP-IDF's default), as on the board.  A
// DigitalSignatureKey commits to its first algorithm, and a later load_digital_signature_key() for the same slot
// retires it, as ports/espressif's does.

// (mbedtls's bignum functions are its private identifiers: the simulated peripheral's own arithmetic.)
#define MBEDTLS_DECLARE_PRIVATE_IDENTIFIERS

#include <string.h>

#include "py/runtime.h"
#include "common-hal/hardwarekey/__init__.h"
#include "common-hal/hardwarekey/board.h"
#include "shared-bindings/hardwarekey/HardwareKey.h"
#include "shared-module/cryptography/hazmat/primitives/asymmetric/rsa/DigitalSignatureKey.h"
#include "psa/crypto.h"
#include "mbedtls/private/bignum.h"

#define DS_MAX_BYTES 512                                    // 4096 bits, the ESP32-S2's largest
#define DS_C_LEN (DS_MAX_BYTES * 3 + 32 + 4 + 4 + 8)        // ESP_DS_C_LEN: 1584
#define DS_DATA_LEN (4 + 16 + DS_C_LEN)                     // sizeof(esp_ds_data_t): 1604

typedef struct {
    uint8_t data[DS_DATA_LEN];
    uint32_t generation;
} ds_slot_cache_t;

static ds_slot_cache_t ds_slot_cache[HARDWAREKEY_EFUSE_SLOT_COUNT];

static mp_int_t slot_of(cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_obj_t *self) {
    return common_hal_hardwarekey_hardwarekey_get_key_slot(MP_OBJ_TO_PTR(self->source_key));
}

void common_hal_cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_construct(
    cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_obj_t *self,
    hardwarekey_hardwarekey_obj_t *source_key, const uint8_t *ds_params, size_t ds_params_len) {
    if (ds_params_len != DS_DATA_LEN) {
        mp_raise_ValueError(MP_ERROR_TEXT("ds_params has the wrong length"));
    }
    ds_slot_cache_t *cache = &ds_slot_cache[common_hal_hardwarekey_hardwarekey_get_key_slot(source_key)];
    memcpy(cache->data, ds_params, DS_DATA_LEN);
    uint32_t rsa_length = cache->data[0] | (cache->data[1] << 8) | (cache->data[2] << 16) | ((uint32_t)cache->data[3] << 24);
    cache->generation++;
    self->generation = cache->generation;
    self->key_id = 0;
    self->committed_alg = PSA_ALG_NONE;
    self->key_size = ((mp_int_t)rsa_length + 1) * 32;
}

mp_int_t common_hal_cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_get_key_size(
    cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_obj_t *self) {
    return self->key_size;
}

psa_key_id_t common_hal_cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_get_key_id(
    cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_obj_t *self) {
    return self->key_id;
}

void common_hal_cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_ensure_algorithm(
    cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_obj_t *self,
    psa_algorithm_t alg, psa_key_usage_t usage) {
    (void)usage;
    if (self->committed_alg != PSA_ALG_NONE) {
        if (self->committed_alg != alg) {
            mp_raise_ValueError(MP_ERROR_TEXT(
                "This key already committed to a different algorithm; call load_digital_signature_key() again to use a different one"));
        }
        return;
    }
    if (self->generation != ds_slot_cache[slot_of(self)].generation) {
        mp_raise_ValueError(MP_ERROR_TEXT(
            "This key's ds_params were replaced by a later load_digital_signature_key() call for the same key slot"));
    }
    if (self->key_size != 1024 && self->key_size != 2048 && self->key_size != 3072 && self->key_size != 4096) {
        mp_raise_ValueError(MP_ERROR_TEXT("ds_params is invalid for this key slot"));
    }
    self->committed_alg = alg;
}

// The peripheral: out = in^Y mod M, in and out key_size / 8 bytes, big-endian.  False if the slot's key is gone,
// or ds_params doesn't decrypt to a well-formed key for it (the peripheral's digest and padding checks).
static bool ds_compute(cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_obj_t *self,
    const uint8_t *in, uint8_t *out) {
    static const uint8_t ones[32] = {
        0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
        0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    };
    const ds_slot_cache_t *cache = &ds_slot_cache[slot_of(self)];
    size_t k = (size_t)self->key_size / 8;
    uint8_t efuse[32], aes_key[32];
    if (!wasm_hardwarekey_efuse_key(slot_of(self), HARDWAREKEY_PURPOSE_DS, efuse)) {
        return false;
    }
    bool ok = false;
    psa_key_id_t key = 0;
    psa_key_attributes_t attr = PSA_KEY_ATTRIBUTES_INIT;
    psa_set_key_type(&attr, PSA_KEY_TYPE_HMAC);
    psa_set_key_algorithm(&attr, PSA_ALG_HMAC(PSA_ALG_SHA_256));
    psa_set_key_usage_flags(&attr, PSA_KEY_USAGE_SIGN_MESSAGE);
    size_t n = 0;
    if (psa_import_key(&attr, efuse, sizeof(efuse), &key) != PSA_SUCCESS) {
        goto out_clear;
    }
    psa_status_t status = psa_mac_compute(key, PSA_ALG_HMAC(PSA_ALG_SHA_256), ones, sizeof(ones), aes_key, sizeof(aes_key), &n);
    psa_destroy_key(key);
    if (status != PSA_SUCCESS) {
        goto out_clear;
    }
    // AES-256-CBC: PSA takes the IV in front of the ciphertext.
    uint8_t *p = m_new(uint8_t, DS_C_LEN);
    attr = psa_key_attributes_init();
    psa_set_key_type(&attr, PSA_KEY_TYPE_AES);
    psa_set_key_algorithm(&attr, PSA_ALG_CBC_NO_PADDING);
    psa_set_key_usage_flags(&attr, PSA_KEY_USAGE_DECRYPT);
    if (psa_import_key(&attr, aes_key, sizeof(aes_key), &key) != PSA_SUCCESS) {
        goto out_free;
    }
    status = psa_cipher_decrypt(key, PSA_ALG_CBC_NO_PADDING, cache->data + 4, 16 + DS_C_LEN, p, DS_C_LEN, &n);
    psa_destroy_key(key);
    if (status != PSA_SUCCESS || n != DS_C_LEN) {
        goto out_free;
    }
    // Padding, length and digest.
    const uint8_t *y = p, *m = p + DS_MAX_BYTES, *md = p + 3 * DS_MAX_BYTES, *mprime_l = md + 32, *pad = mprime_l + 8;
    for (int i = 0; i < 8; i++) {
        if (pad[i] != 0x08) {
            goto out_free;
        }
    }
    uint32_t length = mprime_l[4] | (mprime_l[5] << 8) | (mprime_l[6] << 16) | ((uint32_t)mprime_l[7] << 24);
    if ((length + 1) * 32 != (uint32_t)self->key_size) {
        goto out_free;
    }
    psa_hash_operation_t h = PSA_HASH_OPERATION_INIT;
    uint8_t digest[32];
    if (psa_hash_setup(&h, PSA_ALG_SHA_256) != PSA_SUCCESS
        || psa_hash_update(&h, p, 3 * DS_MAX_BYTES) != PSA_SUCCESS
        || psa_hash_update(&h, mprime_l, 8) != PSA_SUCCESS
        || psa_hash_update(&h, cache->data + 4, 16) != PSA_SUCCESS
        || psa_hash_finish(&h, digest, sizeof(digest), &n) != PSA_SUCCESS
        || memcmp(digest, md, 32) != 0) {
        psa_hash_abort(&h);
        goto out_free;
    }
    // out = in^Y mod M.
    mbedtls_mpi X, Y, M, Z;
    mbedtls_mpi_init(&X);
    mbedtls_mpi_init(&Y);
    mbedtls_mpi_init(&M);
    mbedtls_mpi_init(&Z);
    ok = mbedtls_mpi_read_binary(&X, in, k) == 0
        && mbedtls_mpi_read_binary_le(&Y, y, DS_MAX_BYTES) == 0
        && mbedtls_mpi_read_binary_le(&M, m, DS_MAX_BYTES) == 0
        && mbedtls_mpi_cmp_mpi(&X, &M) < 0
        && mbedtls_mpi_exp_mod(&Z, &X, &Y, &M, NULL) == 0
        && mbedtls_mpi_write_binary(&Z, out, k) == 0;
    mbedtls_mpi_free(&X);
    mbedtls_mpi_free(&Y);
    mbedtls_mpi_free(&M);
    mbedtls_mpi_free(&Z);
out_free:
    memset(p, 0, DS_C_LEN);
    m_del(uint8_t, p, DS_C_LEN);
out_clear:
    memset(efuse, 0, sizeof(efuse));
    memset(aes_key, 0, sizeof(aes_key));
    return ok;
}

void common_hal_cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_sign(
    cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_obj_t *self,
    const uint8_t *data, size_t data_len, uint8_t *sig_out, size_t sig_out_len) {
    // EMSA-PKCS1-v1_5 with SHA-256: 00 01 FF..FF 00, then SHA-256's DigestInfo and the digest.
    static const uint8_t digest_info[19] = {
        0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00, 0x04, 0x20,
    };
    common_hal_cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_ensure_algorithm(self,
        PSA_ALG_RSA_PKCS1V15_SIGN(PSA_ALG_ANY_HASH), PSA_KEY_USAGE_SIGN_MESSAGE | PSA_KEY_USAGE_SIGN_HASH);
    size_t k = (size_t)self->key_size / 8, n = 0;
    if (sig_out_len < k) {
        mp_raise_RuntimeError(NULL);
    }
    uint8_t *em = m_new(uint8_t, k);
    em[0] = 0x00;
    em[1] = 0x01;
    memset(em + 2, 0xff, k - 3 - sizeof(digest_info) - 32);
    em[k - 1 - sizeof(digest_info) - 32] = 0x00;
    memcpy(em + k - sizeof(digest_info) - 32, digest_info, sizeof(digest_info));
    bool ok = psa_hash_compute(PSA_ALG_SHA_256, data, data_len, em + k - 32, 32, &n) == PSA_SUCCESS
        && ds_compute(self, em, sig_out);
    m_del(uint8_t, em, k);
    if (!ok) {
        mp_raise_RuntimeError(NULL);
    }
}

void common_hal_cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_decrypt(
    cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_obj_t *self,
    psa_algorithm_t alg, const uint8_t *ciphertext, size_t ciphertext_len,
    uint8_t *plaintext_out, size_t plaintext_out_size, size_t *output_len) {
    common_hal_cryptography_hazmat_primitives_asymmetric_rsa_digitalsignaturekey_ensure_algorithm(self,
        alg, PSA_KEY_USAGE_DECRYPT);
    if (PSA_ALG_IS_RSA_OAEP(alg)) {
        mp_raise_NotImplementedError(MP_ERROR_TEXT("OAEP requires this build to enable TLS 1.3 support"));
    }
    size_t k = (size_t)self->key_size / 8;
    if (ciphertext_len != k) {
        mp_raise_RuntimeError(NULL);
    }
    // RSAES-PKCS1-v1_5: 00 02, at least 8 nonzero padding bytes, 00, the message.
    uint8_t *em = m_new(uint8_t, k);
    bool ok = ds_compute(self, ciphertext, em) && em[0] == 0x00 && em[1] == 0x02;
    size_t i = 2;
    while (ok && i < k && em[i] != 0x00) {
        i++;
    }
    ok = ok && i < k && i >= 10 && k - i - 1 <= plaintext_out_size;
    if (ok) {
        *output_len = k - i - 1;
        memcpy(plaintext_out, em + i + 1, *output_len);
    }
    memset(em, 0, k);
    m_del(uint8_t, em, k);
    if (!ok) {
        mp_raise_RuntimeError(NULL);
    }
}
