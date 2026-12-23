// The canio chip layer's header is the ESP port's own (its chip layer, ports/espressif/common-hal/canio, is compiled as
// it is over port/twai_sim.c): included from the port's path, so its own includes are the simulator's.  (py/mphal.h
// first: the ESP Listener.c calls mp_hal_is_interrupted, whose declaration its includes bring in on the ESP port.)
#include "py/mphal.h"
#include "../../../espressif/common-hal/canio/Listener.h"
