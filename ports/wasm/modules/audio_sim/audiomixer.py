# SPDX-License-Identifier: MIT
"""audiomixer for the simulator: Mixer and MixerVoice.

A Mixer is played on an audio output (audioio.AudioOut, audiopwmio's,
audiobusio.I2SOut) like a sample; then each voice plays its own sample, at
its own level, through the page's sound (WebAudio mixes them, as the C
module mixes them into one stream).  A voice's level scales 16-bit signed
samples when it starts them.  Same names as the C module.
"""

import time
import _simaudio


class MixerVoice:
    def __init__(self, mixer):
        self._mixer = mixer
        self._id = None
        self._sample = None
        self._loop = False
        self._ends = 0.0
        self.level = 1.0
        self.loop = False

    def play(self, sample, *, loop=False):
        self.stop()
        self._sample, self._loop = sample, loop
        frames = sample._frames() if hasattr(sample, "_frames") else 0
        self._ends = time.monotonic() + frames / max(1, sample.sample_rate)
        if self._mixer._output is None:
            return                          # the mixer isn't playing on an output yet: silent, as on a board
        if hasattr(sample, "_encoded"):
            data, kind, ms = sample._encoded()
            self._id = _simaudio.play_encoded(data, kind, loop, ms)
        elif hasattr(sample, "_pcm"):
            pcm = sample._pcm()
            data, rest = pcm[0], pcm[1:]
            if self.level != 1.0 and len(rest) >= 4 and rest[1] == 16 and rest[3]:
                import array
                a = array.array("h", bytes(data))
                k = max(0.0, min(1.0, float(self.level)))
                for i in range(len(a)):
                    a[i] = int(a[i] * k)
                data = bytes(a)
            self._id = _simaudio.play(data, *rest, loop)

    def stop(self):
        if self._id is not None:
            _simaudio.stop(self._id)
        self._id = None
        self._sample = None

    @property
    def playing(self):
        if self._sample is None:
            return False
        if self._loop:
            return True
        if time.monotonic() >= self._ends:
            self._sample = None
            self._id = None
            return False
        return True


class Mixer:
    def __init__(self, *, voice_count=2, buffer_size=1024, channel_count=2, bits_per_sample=16,
                 samples_signed=True, sample_rate=8000):
        self.sample_rate = sample_rate
        self.channel_count = channel_count
        self.bits_per_sample = bits_per_sample
        self.samples_signed = samples_signed
        self._output = None
        self.voice = tuple(MixerVoice(self) for _ in range(voice_count))

    def _attach_output(self, output):
        self._output = output

    def _detach_output(self):
        for v in self.voice:
            v.stop()
        self._output = None

    @property
    def playing(self):
        return any(v.playing for v in self.voice)

    def play(self, sample, *, voice=0, loop=False):
        self.voice[voice].play(sample, loop=loop)

    def stop_voice(self, voice=0):
        self.voice[voice].stop()

    def deinit(self):
        self._detach_output()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.deinit()
