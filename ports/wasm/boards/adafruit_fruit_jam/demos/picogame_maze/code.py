# A first-person maze on the Fruit Jam's DVI output, drawn by picogame (CircuitPython's game engine) with the
# raycaster from picogame-libs (picogame_ray): the scene is composited straight into the DVI framebuffer
# (picogame.Framebuffer), and picogame3d casts the rays.  Hold BUTTON1 to turn left, BUTTON3 to turn right, BUTTON2
# to walk.  The orange wall is the way out.
import math
import time
import board
import keypad
import picogame as pg
import picogame_game
import picogame_ray

W, H = 320, 240
display = picogame_game.open_framebuffer(W, H)  # 320x240 in 16-bit colour, doubled to 640x480 on the monitor
scene, _, _ = picogame_game.setup(display)

MAP = [
    "1111111111",
    "1000000001",
    "1011110101",
    "1000010101",
    "1110010101",
    "1000110101",
    "1010000101",
    "1011111101",
    "1000000002",
    "1111111111",
]
WALLS = {
    1: (pg.rgb565(150, 150, 165), pg.rgb565(95, 95, 115)),
    2: (pg.rgb565(240, 140, 40), pg.rgb565(170, 95, 25)),
}
rc = picogame_ray.Raycaster(MAP, WALLS, pg.rgb565(40, 60, 140), pg.rgb565(70, 60, 50), stride=1)
scene.add(pg.StripDraw(rc.draw, 0, 0, W, H))

keys = keypad.Keys((board.BUTTON1, board.BUTTON2, board.BUTTON3), value_when_pressed=False, pull=True)
held = [False, False, False]
x, y, heading = 1.5, 1.5, 0.0
print("Fruit Jam maze: BUTTON1 left, BUTTON2 walk, BUTTON3 right")

last = time.monotonic()
while True:
    event = keys.events.get()
    while event:
        held[event.key_number] = event.pressed
        event = keys.events.get()
    now = time.monotonic()
    dt = min(now - last, 0.1)
    last = now
    if held[0]:
        heading -= 2.0 * dt
    if held[2]:
        heading += 2.0 * dt
    if held[1]:
        nx = x + math.cos(heading) * 2.0 * dt
        ny = y + math.sin(heading) * 2.0 * dt
        if not rc.solid(int(nx), int(y)):
            x = nx
        if not rc.solid(int(x), int(ny)):
            y = ny
        if int(x) == 8 and int(y) == 8:
            print("Out of the maze!")
            x, y, heading = 1.5, 1.5, 0.0
    rc.cast(x, y, heading, W, H)
    scene.refresh()
    time.sleep(0.02)
