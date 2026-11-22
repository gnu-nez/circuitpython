// The simulator's stand-in for ESP-IDF's hal/twai_ll.h (the ESP32-S2's: components/esp_hal_twai/esp32s2/include/hal/
// twai_ll.h at 2b900d12): the three functions the ESP canio Listener uses to program the controller's acceptance filter,
// with the driver's signatures (static inline there; port/twai_sim.c here, where the filter is applied as the
// controller applies it: single filter, a set mask bit = don't care).
#pragma once
#include "driver/twai.h"
typedef struct twai_dev_s { int unused; } twai_dev_t;
extern twai_dev_t TWAI;
void twai_ll_enter_reset_mode(twai_dev_t *hw);
void twai_ll_exit_reset_mode(twai_dev_t *hw);
void twai_ll_set_acc_filter(twai_dev_t *hw, uint32_t code, uint32_t mask, bool single_filter);
