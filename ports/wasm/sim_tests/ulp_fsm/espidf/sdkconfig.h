// (The harness's stand-in for sdkconfig.h: CircuitPython's S2 ULP configuration.)
#pragma once
#define CONFIG_IDF_TARGET_ESP32S2 1
#define CONFIG_ULP_COPROC_ENABLED 1
#define CONFIG_ULP_COPROC_TYPE_FSM 1
#define CONFIG_ULP_COPROC_RESERVE_MEM 8144
