// The espnow chip layer's header is the ESP port's own (ports/espressif/common-hal/espnow, compiled as it is over
// port/espnow_sim.c): included from the port's path, so its own includes are the simulator's.  (py/mphal.h first:
// the ESP ESPNow.c calls mp_hal_ticks_ms, a macro in the ESP port's mphalport.h, a function declared there here.)
#include "py/mphal.h"
#include "../../../espressif/common-hal/espnow/ESPNow.h"
