// This file is part of the CircuitPython project: https://circuitpython.org
//
// SPDX-License-Identifier: MIT
//
// The PSA configuration of the port's hashlib, and of hmac on the boards that have it: CircuitPython's own for a
// board without ssl, with HMAC added when the board's firmware has hmac.  (A real board with hmac has ssl, and
// HMAC from the full configuration, lib/mbedtls_config/tf_psa_crypto_config.h; hmac takes only "sha256" and
// "sha1", which this one has.)
#pragma once
#include "../../../lib/mbedtls_config/tf_psa_crypto_config_hashlib.h"
#if CIRCUITPY_HMAC
#define PSA_WANT_ALG_HMAC
#define PSA_WANT_KEY_TYPE_HMAC
#endif
