# SPDX-License-Identifier: MIT
"""audiomp3 for the simulator: MP3Decoder.

The file's frame headers give its sample rate, channels and length, so
AudioOut plays it for as long as the real one would; the file itself goes to
the host through _simaudio, and the page decodes and plays it with WebAudio.
Same names as the C module.
"""

_BITRATES = (0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320)   # MPEG-1 Layer III, kbit/s
_BITRATES2 = (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160)       # MPEG-2/2.5 Layer III
_RATES = {3: (44100, 48000, 32000), 2: (22050, 24000, 16000), 0: (11025, 12000, 8000)}


def _scan(data):
    """(sample_rate, channels, samples per channel) from the frame headers."""
    i, n = 0, len(data)
    if data[:3] == b"ID3" and n > 10:                       # skip an ID3v2 tag
        i = 10 + ((data[6] << 21) | (data[7] << 14) | (data[8] << 7) | data[9])
    rate = channels = 0
    samples = 0
    while i + 4 <= n:
        if data[i] != 0xFF or (data[i + 1] & 0xE0) != 0xE0:
            i += 1
            continue
        version = (data[i + 1] >> 3) & 3                     # 3: MPEG-1, 2: MPEG-2, 0: MPEG-2.5
        layer = (data[i + 1] >> 1) & 3
        br_index = data[i + 2] >> 4
        sr_index = (data[i + 2] >> 2) & 3
        if version == 1 or layer != 1 or br_index in (0, 15) or sr_index == 3:
            i += 1
            continue
        r = _RATES[version][sr_index]
        padding = (data[i + 2] >> 1) & 1
        if version == 3:
            length = 144000 * _BITRATES[br_index] // r + padding
            per_frame = 1152
        else:
            length = 72000 * _BITRATES2[br_index] // r + padding
            per_frame = 576
        if not rate:
            rate, channels = r, 1 if (data[i + 3] >> 6) == 3 else 2
        samples += per_frame
        i += max(4, length)
    return rate, channels, samples


class MP3Decoder:
    def __init__(self, file, buffer=None):
        self.bits_per_sample = 16
        self.samples_decoded = 0
        self.rms_level = 0.0
        self.file = file

    @property
    def file(self):
        return self._file

    @file.setter
    def file(self, file):
        if isinstance(file, str):
            file = open(file, "rb")
        self._file = file
        file.seek(0)
        self._data = file.read()
        self.sample_rate, self.channel_count, self._samples = _scan(self._data)
        if not self.sample_rate:
            raise ValueError("Failed to parse MP3 file")

    def open(self, filepath):
        self.file = filepath

    def _frames(self):
        return self._samples

    def _encoded(self):
        return self._data, 0, int(self._samples * 1000 / self.sample_rate)   # 0: MP3

    def deinit(self):
        self._data = b""

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.deinit()
