# IR: the remote's Vol+ arrives at IR_RX (at 0.3 s) as an NEC pulse train,
# decoded here as adafruit_irremote does; then an NEC code goes out of IR_TX.
import array, time, board, pulseio
pulsein = pulseio.PulseIn(board.IR_RX, maxlen=120, idle_state=True)
t = time.monotonic()
while len(pulsein) < 67 and time.monotonic() - t < 2:
    time.sleep(0.01)
pulses = [pulsein[i] for i in range(len(pulsein))]
bits = [1 if pulses[i] > 1100 else 0 for i in range(3, 67, 2)]
code = [int("".join(str(b) for b in bits[k * 8:k * 8 + 8]), 2) for k in range(4)]
print("received", len(pulses), "pulses:", code)
out = pulseio.PulseOut(board.IR_TX, frequency=38000, duty_cycle=2 ** 15)
out.send(array.array("H", [9000, 4500] + [562, 1687] * 8 + [562, 562] * 16 + [562, 1687] * 8 + [562]))
