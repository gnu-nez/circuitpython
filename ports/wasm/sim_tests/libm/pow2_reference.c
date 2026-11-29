// synthio's note-to-frequency, as a board computes it: shared-module/synthio/__init__.c's formula with lib/libm's powf
// (gcc on a board keeps powf(2, x) a call to powf), through REPR_C floats (each value a Python program holds).
#include <stdio.h>
#include <stdint.h>
#include <string.h>
float powf(float, float);
static uint32_t b(float f) { uint32_t u; memcpy(&u, &f, 4); return u; }
static float T(float f) { uint32_t u; memcpy(&u, &f, 4); u &= ~3u; u |= (u >> 2) & 3u; memcpy(&f, &u, 4); return f; }
static float voct(float octave) { return (float)8372 * powf(2.0f, octave - 7); }
int main(void) {
    uint32_t u; float x;
    while (scanf("%x", &u) == 1) {
        memcpy(&x, &u, 4); x = T(x);
        printf("%08x %08x\n", b(T(voct(x))), b(T(voct(x / 12.0f - 3))));   // voct_to_hz(x), midi_to_hz(x)
    }
    return 0;
}
