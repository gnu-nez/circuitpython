# What a program writes to a DAC (analogio.AnalogOut) reaches the devices on the pin, the logic
# analyzer and MCP, as a PWM output does, and stops when the program ends.  Review finding R9:
# the value went only into a slot of port memory that nothing live reads.  The device
# (t44_analog_out.devices.mjs) lists what it was told.
import analogio
import board

dac = analogio.AnalogOut(board.A0)
dac.value = 32768
dac.value = 65535
print("left on")
