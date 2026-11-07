# SPDX-License-Identifier: MIT
"""audiocore for the simulator: RawSample and WaveFile (see modules/audio_sim/README.md)."""


class RawSample:
    """A raw audio sample buffer in memory."""

    def __init__(self, buffer, *, channel_count=1, sample_rate=8000, single_buffer=True):
        if channel_count not in (1, 2):
            raise ValueError("channel_count must be 1 or 2")
        self._buffer = buffer
        self.channel_count = channel_count
        self.sample_rate = sample_rate
        self.bits_per_sample = 8 * getattr(buffer, "itemsize", 1) if hasattr(buffer, "itemsize") else 16

    def _frames(self):
        return len(self._buffer) // self.channel_count

    def deinit(self):
        self._buffer = None

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.deinit()


class WaveFile:
    """A .wav file opened for reading (8- or 16-bit PCM)."""

    def __init__(self, file, buffer=None):
        if isinstance(file, str):
            file = open(file, "rb")
        self._file = file
        header = file.read(44)
        if header[0:4] != b"RIFF" or header[8:12] != b"WAVE":
            raise ValueError("Invalid wave file")
        self.channel_count = header[22] | (header[23] << 8)
        self.sample_rate = int.from_bytes(header[24:28], "little")
        self.bits_per_sample = header[34] | (header[35] << 8)
        size = int.from_bytes(header[40:44], "little")
        self._frame_count = size // max(1, self.channel_count * self.bits_per_sample // 8)

    def _frames(self):
        return self._frame_count

    def deinit(self):
        if self._file:
            self._file.close()
            self._file = None

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.deinit()
