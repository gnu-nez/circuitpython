// The espcamera chip layer's header is the ESP port's own (its chip layer, ports/espressif/common-hal/espcamera,
// is compiled as it is over port/esp_camera_sim.c): included from the port's path, so its own includes
// (common-hal/busio/I2C.h, ...) are the simulator's.
#include "../../../espressif/common-hal/espcamera/Camera.h"
