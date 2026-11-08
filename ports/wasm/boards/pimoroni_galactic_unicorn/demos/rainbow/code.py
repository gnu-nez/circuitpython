# Galactic (or Cosmic, or Stellar) Unicorn: a scrolling rainbow; A-D change its speed and direction,
# BRIGHTNESS up/down (LUX) change the brightness, VOLUME up plays a tone.
import time
import galactic_unicorn

gu = galactic_unicorn.unicorn(brightness=0.6)     # Galactic, Cosmic or Stellar, from board.board_id

def hsv(h):
    i = int(h * 6) % 6
    f = h * 6 - int(h * 6)
    q, t = int(255 * (1 - f)), int(255 * f)
    return ((255, t, 0), (q, 255, 0), (0, 255, t), (0, q, 255), (t, 0, 255), (255, 0, q))[i]

speed, offset = 0.02, 0.0
while True:
    if gu.is_pressed(gu.SWITCH_A):
        speed = 0.02
    if gu.is_pressed(gu.SWITCH_B):
        speed = 0.06
    if gu.is_pressed(gu.SWITCH_C):
        speed = -0.03
    if gu.is_pressed(gu.SWITCH_D):
        speed = 0.0
    if gu.is_pressed(gu.SWITCH_BRIGHTNESS_UP):
        gu.adjust_brightness(0.02)
    if gu.is_pressed(gu.SWITCH_BRIGHTNESS_DOWN):
        gu.adjust_brightness(-0.02)
    if gu.is_pressed(gu.SWITCH_VOLUME_UP):
        gu.play_tone(880, 0.1)
    for x in range(gu.WIDTH):
        r, g, b = hsv((x / gu.WIDTH + offset) % 1.0)
        for y in range(gu.HEIGHT):
            gu.set_pixel(x, y, r, g, b)
    offset += speed
    time.sleep(0.02)
