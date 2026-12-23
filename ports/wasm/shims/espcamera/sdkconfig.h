// The simulator's stand-in for ESP-IDF's generated sdkconfig.h (esp_camera.h and the ESP espcamera chip layer read it).
#pragma once
// The MagTag is configured with SPIRAM (its 2 MB of PSRAM: espidf.get_total_psram()); the ESP chip layer requires it.
#define CONFIG_SPIRAM 1
