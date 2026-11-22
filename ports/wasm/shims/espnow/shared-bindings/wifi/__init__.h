// The simulator's stand-in for CircuitPython's shared-bindings/wifi/__init__.h, for the ESP espnow chip layer only (on
// the include path for that module's build): wifi is a Python stand-in here, so its C radio object and the three
// functions the chip layer calls are port/espnow_sim.c's, over the radio state the stand-in shares (port/simnet.c).
#pragma once
#include <stdbool.h>
typedef struct { int unused; } wifi_radio_obj_t;
extern wifi_radio_obj_t common_hal_wifi_radio_obj;
void common_hal_wifi_init(bool user_initiated);
bool common_hal_wifi_radio_get_enabled(wifi_radio_obj_t *self);
void common_hal_wifi_radio_set_enabled(wifi_radio_obj_t *self, bool enabled);
