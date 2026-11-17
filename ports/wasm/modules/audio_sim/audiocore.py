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
        # Bits and signedness come from the buffer's type, as in the C
        # RawSample; _simaudio reads it (Python can't see an array's typecode).
        self.bits_per_sample = 8 * (len(bytes(buffer)) // max(1, len(buffer)))

    def _frames(self):
        return len(self._buffer) // self.channel_count

    def _pcm(self):
        return self._buffer, self.sample_rate, 0, self.channel_count, False     # 0: from the buffer's type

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
        # As CircuitPython's WaveFile.c reads it: "RIFF", "WAVEfmt ", a format chunk of 16, 18 or 40
        # bytes (PCM; WAVE_FORMAT_EXTENSIBLE with a PCM subformat at 40), then the chunks walked to
        # "data" (LIST and others before it skipped).  It read a fixed 44-byte header, so an 18-byte
        # format chunk (allowed, and common) put the data size at the wrong place.
        header = file.read(16)
        if len(header) < 16 or header[0:4] != b"RIFF" or header[8:16] != b"WAVEfmt ":
            raise ValueError("Invalid wave file")
        format_size = int.from_bytes(file.read(4), "little")
        if format_size not in (16, 18, 40):
            raise ValueError("Invalid format chunk size")
        fmt = file.read(format_size)
        if len(fmt) != format_size:
            raise ValueError("Invalid file")
        audio_format = fmt[0] | (fmt[1] << 8)
        self.channel_count = fmt[2] | (fmt[3] << 8)
        self.sample_rate = int.from_bytes(fmt[4:8], "little")
        self.bits_per_sample = fmt[14] | (fmt[15] << 8)
        extra = fmt[16] | (fmt[17] << 8) if format_size >= 18 else 0
        if ((format_size != 40 and audio_format != 1) or self.channel_count > 2 or self.bits_per_sample > 16
                or (format_size == 18 and extra != 0)
                or (format_size == 40 and (audio_format != 0xFFFE or (fmt[24] | (fmt[25] << 8)) != 1
                                           or (fmt[18] | (fmt[19] << 8)) != self.bits_per_sample))):
            raise ValueError("Format not supported")
        while True:
            tag = file.read(4)
            if len(tag) < 4:
                raise ValueError("Invalid file")
            size = int.from_bytes(file.read(4), "little")
            if tag == b"data":
                break
            file.seek(size, 1)              # (as WaveFile.c: the length, no padding)
        self._data_offset = file.tell()
        self._frame_count = size // max(1, self.channel_count * self.bits_per_sample // 8)
        self._data_size = size

    def _frames(self):
        return self._frame_count

    def _pcm(self):
        # The whole data chunk (WAV: 16-bit samples are signed, 8-bit unsigned).
        self._file.seek(self._data_offset)
        data = self._file.read(self._data_size)
        return data, self.sample_rate, self.bits_per_sample, self.channel_count, self.bits_per_sample == 16

    def deinit(self):
        if self._file:
            self._file.close()
            self._file = None

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.deinit()
