// Board-side reference: MicroPython's lib/libm compiled for the host as a board compiles it (single-precision
// constants, no fused multiply-add: a Cortex-M0+), printing each function's result bits for the inputs given.
#include <stdio.h>
#include <stdint.h>
#include <string.h>
float sinf(float), cosf(float), tanf(float), expf(float), logf(float), powf(float, float), atan2f(float, float),
      asinf(float), acosf(float), atanf(float), sqrtf(float), log10f(float), log2f(float);
static uint32_t b(float f) { uint32_t u; memcpy(&u, &f, 4); return u; }
// MicroPython's REPR_C, as CircuitPython's boards (py/circuitpy_mpconfig.h): a float stored as an object keeps all but
// its 2 lowest bits (py/obj.h: mp_obj_new_float masks them for the tag), so each value a Python program holds is that.
static float T(float f) { uint32_t u; memcpy(&u, &f, 4); u &= ~3u; u |= (u >> 2) & 3u; memcpy(&f, &u, 4); return f; }   // (py/obj.h: mp_obj_float_get refills the 2 bits from bits 2-3)
int main(void) {
    uint32_t u; float x;
    while (scanf("%x", &u) == 1) {
        memcpy(&x, &u, 4);
        x = T(x);
        float a = T(x < 0 ? -x : x), c = T(0.37f);
        printf("%08x %08x %08x %08x %08x %08x %08x %08x %08x %08x\n", b(T(sinf(x))), b(T(cosf(x))), b(T(tanf(x))), b(T(expf(T(x / 8)))),
               b(T(logf(a))), b(T(powf(a, c))), b(T(atan2f(x, T(1.5f)))), b(T(asinf(T(x / 64)))), b(T(atanf(x))), b(T(sqrtf(a))));
    }
    return 0;
}
