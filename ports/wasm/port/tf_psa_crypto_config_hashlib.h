// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// The PSA configuration of the port's hashlib, and of hmac, hardwarekey and cryptography on the boards that have them: CircuitPython's own for a
// board without ssl, with HMAC added when the board's firmware has hmac.  (A real board with hmac has ssl, and
// HMAC from the full configuration, lib/mbedtls_config/tf_psa_crypto_config.h; hmac takes only "sha256" and
// "sha1", which this one has.)
#pragma once
#include "../../../lib/mbedtls_config/tf_psa_crypto_config_hashlib.h"
// On the ESP32-S2 (CIRCUITPY_HARDWAREKEY here) mbedtls allocates from ESP-IDF's heap, outside CircuitPython's, so
// the eFuse keys imported as the chip starts (common-hal/hardwarekey) outlive each VM: here the C library's heap,
// in place of CircuitPython's tracked allocations, which last one VM.
#if CIRCUITPY_HARDWAREKEY
#undef MBEDTLS_PLATFORM_STD_CALLOC
#undef MBEDTLS_PLATFORM_STD_FREE
#define MBEDTLS_PLATFORM_STD_CALLOC calloc
#define MBEDTLS_PLATFORM_STD_FREE free
#endif
#if CIRCUITPY_HMAC || CIRCUITPY_HARDWAREKEY
#define PSA_WANT_ALG_HMAC
#define PSA_WANT_KEY_TYPE_HMAC
#endif
// cryptography (the MagTag's): P-256 ECDSA verification for its ec module, and AES-256-CBC for the simulated Digital
// Signature peripheral's decryption of ds_params (common-hal/cryptography), which a real board does in hardware.
#if CIRCUITPY_CRYPTOGRAPHY
#define PSA_WANT_ALG_ECDSA
#define PSA_WANT_ECC_SECP_R1_256
#define PSA_WANT_KEY_TYPE_ECC_PUBLIC_KEY
#define PSA_WANT_KEY_TYPE_AES
#define PSA_WANT_ALG_CBC_NO_PADDING
#endif
