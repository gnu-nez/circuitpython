# Real pins over USB

The page's **Real pins over USB** card drives a real CircuitPython board's pins as the program in the
simulator drives the simulated ones: a simulated blink lights a real LED.  It talks to the real board
through its REPL over USB serial (Web Serial), so the real board needs nothing but CircuitPython.

What it does today (stage 1): **digital outputs**.  Only the pins you tick are driven, each on the
real board's pin of the name you give (the same name by default).  A pin the program releases
(`deinit()`) becomes an input on the real board too (in the page mode; see "The two page modes").
Not yet: inputs read back from the real board, PWM, NeoPixels, I2C or SPI (FUTURE-WORK.md, "Real pins
over USB": stages 2 and 3).

## Testing it on a board

You need: Chrome or Edge on a desktop computer (Web Serial; not Firefox or Safari), a board running
CircuitPython (these steps use a Raspberry Pi Pico 2 W), and a USB cable that carries data.

1. **Prepare the board.**  Put CircuitPython on it (the UF2 from circuitpython.org).  Close anything
   else that has its serial port open (Mu, Thonny, a terminal's `screen`): a port opens once at a time.
2. **Serve and open the simulator** (from `ports/wasm`, after building the Pico 2 W):

   ```
   python3 -m http.server 8000
   ```

   then open `http://localhost:8000/board.html?board=raspberry_pi_pico2_w` in Chrome or Edge.
3. **Connect.**  In the **Real pins over USB** card (below the board): **Connect a board…**, then pick
   the board in the browser's list (a Pico shows as its USB serial device, e.g. "Pico 2 W" on a COM port,
   or `/dev/ttyACM0`).  The status says *connected*.
4. **The first test needs no wiring: the board's own LED.**  Tick **LED** (the real board's name is LED
   too), then **Start**.  The status says *mirroring LED → LED*.  Starting stops whatever program the
   real board was running.  In the simulator's editor, run:

   ```python
   import time
   import board
   import digitalio

   led = digitalio.DigitalInOut(board.LED)
   led.switch_to_output()
   while True:
       led.value = not led.value
       time.sleep(0.5)
   ```

   The real board's LED blinks with the simulated one, once a second, a few tens of milliseconds behind.
5. **Then a pin you wire.**  Unplug the board, connect an LED with a resistor (220-1000 Ω) from **GP15**
   to **GND** (the LED's long leg towards GP15), plug it back in, Connect again, tick **GP15**, Start, and
   run the same program with `board.GP15` in place of `board.LED`.
6. **Stop.**  **Stop** releases every pin it drove (they become inputs) and leaves the real board at its
   REPL.  To run the real board's own `code.py` again, reset it (unplug and plug it in, or press Ctrl-D
   in a serial terminal).

## If something goes wrong

| What you see | What to do |
| --- | --- |
| *Web Serial isn't in this browser* | Use Chrome or Edge on a desktop computer. |
| The board isn't in the browser's list | Check the cable carries data; close other programs using the port; on Linux, your user may need to be in the `dialout` group. |
| *couldn't start: the board refused the set-up* | The board isn't at a CircuitPython REPL (safe mode, or another firmware): reset it and Connect again. |
| *the board said: AttributeError: ... has no attribute 'X'* | The real board has no pin named X: type its own name for that pin in the box beside it. |
| The real pin doesn't follow | Check the pin is ticked and Start was pressed after ticking; the status line names the pins it mirrors. |

Only tick pins whose wiring you know: the card drives each ticked pin high or low as the program does,
at the real board's 3.3 V.

## The two page modes

The simulator runs CircuitPython either on the page's own thread or in a Web Worker, a background
thread, so the page stays responsive while a program runs.  The card works in both, in two ways:

* **The page mode** (`board.html?...&worker=0`): the simulated board's pins live on the page, and the
  card's mirror is a device on them, told of every change the instant the program makes it, including
  a pin being released.
* **The worker mode** (the default): the pins live in the worker, and the page keeps a copy of their
  levels that the worker sends each frame (about 60 times a second).  The card compares that copy with
  the last one each frame and sends what changed.  So it sees levels a frame at a time: a pulse shorter
  than a frame can be missed, and a released pin stays at its last level on the real board (the copy
  says levels, not which pins are driven).  For those, use the page mode.

Either way, changes are gathered and sent at most every 30 ms, one command at a time, so the real pins
follow by about one round trip to the board.

## The automated tests

* `sim_tests/realpins/test_mirror.mjs`: the raw-REPL client and the mirror, against a second
  simulated Pico 2 W at its REPL (CircuitPython's own raw REPL answering).
* `sim_tests/browser/realpins_page.mjs`: the card in both page modes, with a stand-in serial port.

The code: `js/realpins/` (the raw-REPL client, the mirror, the Web Serial transport) and
`js/ui/realpins-card.mjs`.
