# Other IR protocols with adafruit_irremote (from the bundle, in lib/): a Sony
# 12-bit code (command 21, address 1) and a Samsung code arrive at IR_RX and
# decode (the bits in the order sent: Sony's least significant first); an RC5
# code is biphase, which adafruit_irremote's mark/space decoding turns into
# meaningless bits, as it would on a board; then the
# board sends a Sony code with GenericTransmit, which the IR LED's model reads.
import array, sys, time, board, pulseio
sys.path.append("/sim_tests/boards/circuitplayground_express/lib")
import adafruit_irremote
pulsein = pulseio.PulseIn(board.IR_RX, maxlen=200, idle_state=True)
decoder = adafruit_irremote.GenericDecode()
for name in ("sony", "samsung", "rc5"):
    pulses = decoder.read_pulses(pulsein, max_pulse=5000, blocking=True)
    try:
        print(name, decoder.decode_bits(pulses))
    except adafruit_irremote.IRDecodeException as e:
        print(name, "can't decode:", type(e).__name__)
# Sony SIRC, least significant bit first: power (command 21) to a TV (address 1).
value = 21 | (1 << 7)
train = [2400]
for i in range(12):
    train += [600, 1200 if (value >> i) & 1 else 600]
out = pulseio.PulseOut(board.IR_TX, frequency=40000, duty_cycle=2 ** 15)
out.send(array.array("H", train))
print("sent", len(train), "pulses")
