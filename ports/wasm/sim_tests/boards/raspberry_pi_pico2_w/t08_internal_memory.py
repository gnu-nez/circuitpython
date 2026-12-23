# microcontroller.internal_memory on the Pico 2 W: its heap is in internal RAM already, so the block changes nothing.
import microcontroller
print(type(microcontroller.internal_memory).__name__)
with microcontroller.internal_memory:
    a = bytearray(65536)
    with microcontroller.internal_memory:
        b = bytearray(65536)
print("128 KB inside: ok")
