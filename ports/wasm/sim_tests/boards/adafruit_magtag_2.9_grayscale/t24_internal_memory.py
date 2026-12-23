# microcontroller.internal_memory: the MagTag's heap is in PSRAM, so what its block allocates comes from internal
# RAM, which runs out long before the heap does.
import microcontroller
print(type(microcontroller.internal_memory).__name__)
with microcontroller.internal_memory:
    a = bytearray(32768)
print("32 KB inside: ok")
try:
    with microcontroller.internal_memory:
        b = bytearray(65536)
    print("64 KB more inside: ok")
except MemoryError:
    print("64 KB more inside: MemoryError")
c = bytearray(65536)
print("64 KB outside: ok")
with microcontroller.internal_memory:
    with microcontroller.internal_memory:
        d = bytearray(1024)
print("nested: ok")
