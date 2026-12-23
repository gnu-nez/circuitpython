# Sound from the Fruit Jam's TLV320DAC3100: a short tune played with synthio, sent over I2S to the DAC, which
# Adafruit's adafruit_tlv320 driver sets up.  BUTTON1 picks the headphones, BUTTON2 the speaker, BUTTON3 plays the
# tune again.  The page's Audio line shows each output's level.
import time
import board
import audiobusio
import keypad
import synthio
import adafruit_tlv320

dac = adafruit_tlv320.TLV320DAC3100(board.I2C())
dac.configure_clocks(sample_rate=22050, bit_depth=16)
dac.speaker_output = True
audio = audiobusio.I2SOut(board.I2S_BCLK, board.I2S_WS, board.I2S_DIN)
synth = synthio.Synthesizer(sample_rate=22050)
audio.play(synth)
keys = keypad.Keys((board.BUTTON1, board.BUTTON2, board.BUTTON3), value_when_pressed=False, pull=True)

TUNE = (60, 64, 67, 72, 67, 64, 60)


def play_tune():
    for note in TUNE:
        synth.press(note)
        time.sleep(0.18)
        synth.release(note)
        time.sleep(0.02)


print("speaker on; BUTTON1 headphones, BUTTON2 speaker, BUTTON3 the tune again")
play_tune()
while True:
    event = keys.events.get()
    if event and event.pressed:
        if event.key_number == 0:
            dac.speaker_output = False
            dac.headphone_output = True
            print("headphones")
        elif event.key_number == 1:
            dac.headphone_output = False
            dac.speaker_output = True
            print("speaker")
        play_tune()
    time.sleep(0.01)
