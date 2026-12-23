# Circuit Playground Express artwork

- `cpx-front.svg` is the breadboard image of the "Adafruit Circuit Playground Express" part from Adafruit's Fritzing library (https://github.com/adafruit/Fritzing-Library, `parts/Adafruit Circuit Playground Express.fzpz`), unchanged.
- `crickit-front.svg` is the breadboard image of "Adafruit Crickit for Circuit Playground Express" (`parts/Adafruit Crickit for Circuit Playground Express.fzpz`), unchanged.

Copyright Adafruit Industries, licensed under Creative Commons Attribution-ShareAlike 3.0 Unported (https://creativecommons.org/licenses/by-sa/3.0/). These files keep that license; the rest of the port is MIT.

The board view (`js/ui/cpx-board-view.mjs`) draws on top of `cpx-front.svg`, in its coordinates (viewBox 0 0 144.07469 143.38344):
- the 10 NeoPixels;
- the red LED (D13);
- buttons A and B;
- the slide switch;
- the touch pads (the part's connector positions);
- pin labels.
