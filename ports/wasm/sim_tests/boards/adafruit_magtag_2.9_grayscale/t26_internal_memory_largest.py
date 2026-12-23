# The limit of microcontroller.internal_memory at the start of a program: a real MagTag running 11.0.1 made a
# bytearray of 34816 bytes inside it, and not one of 35840 (2026-12-23).
import microcontroller
for n in (35840, 34816):
    try:
        with microcontroller.internal_memory:
            b = bytearray(n)
        print(n, "ok")
    except MemoryError:
        print(n, "MemoryError")
