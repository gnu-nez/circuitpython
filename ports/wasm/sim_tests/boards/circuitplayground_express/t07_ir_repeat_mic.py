# A held remote button: the code, then NEC repeat codes (9 ms, 2.25 ms,
# 0.56 ms) about every 108 ms; and the microphone's samples, a real 440 Hz
# tone from the microphone model at the rate asked for (zero crossings).
import array, time, board, pulseio, audiobusio
p = pulseio.PulseIn(board.IR_RX, maxlen=200, idle_state=True)
time.sleep(0.65)                     # the button is held from 0.2 s to 0.58 s
pulses = [p[i] for i in range(len(p))]
repeats = sum(1 for i in range(len(pulses) - 2) if 8000 < pulses[i] < 10000 and 2000 < pulses[i + 1] < 3000 and pulses[i + 2] < 700)
print("code pulses", len(pulses) - 3 * repeats, "repeats", repeats)
mic = audiobusio.PDMIn(board.MICROPHONE_CLOCK, board.MICROPHONE_DATA, sample_rate=16000, bit_depth=16)
# (From bytes, which MicroPython takes as the array's memory: [0] * 1600 made a 6.4 KB list beside the 3.2 KB array,
# about all a CPX's heap allows at once; the GC stress build, collecting as a board does, raised MemoryError there.)
buf = array.array("H", bytes(3200))
mic.record(buf, len(buf))
crossings = sum(1 for i in range(1, len(buf)) if (buf[i - 1] < 32768) != (buf[i] < 32768))
print("mic tone Hz", round(crossings / 2 / 0.1, -1))
