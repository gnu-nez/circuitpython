# microcontroller.nvm, as the board has it: its size (the chip family's), erased (0xFF) until written,
# a write read back, and a write past its end refused (CircuitPython's own binding decides how).
import microcontroller
n = microcontroller.nvm
print(len(n), n[0], n[len(n) - 1])
n[0:3] = b"abc"
print(bytes(n[0:3]))
try:
    n[len(n) - 1:len(n) + 1] = b"xy"
    print("no error")
except Exception as e:
    print(type(e).__name__, e)
