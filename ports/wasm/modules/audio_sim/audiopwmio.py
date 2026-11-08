# SPDX-License-Identifier: MIT
"""audiopwmio for the simulator: PWMAudioOut, audio as PWM on a pin (the
Circuit Playground Bluefruit's speaker, RP2040 boards).  The same playback as
audioio's (modules/audio_sim/_simaudioout.py).
"""

from _simaudioout import AudioOut as _AudioOut


class PWMAudioOut(_AudioOut):
    """Audio output as PWM on a pin (board.SPEAKER on the Circuit Playground Bluefruit)."""
