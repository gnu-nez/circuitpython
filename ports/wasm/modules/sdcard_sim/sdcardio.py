# SPDX-License-Identifier: MIT
"""sdcardio for the simulator: an SD card that is a real block device.

The card is in the slot when the host's drive folder has a folder /.sdcard
(the page, MCP or a test puts files there).  SDCard() then succeeds: the card
is a FAT image (port/sim_card.c) filled from that folder, and
storage.mount(storage.VfsFat(card), "/sd") mounts it with CircuitPython's own
VfsFat, as on a board; what a program writes there goes back to the folder
when it ends.  With no such folder the slot is empty: SDCard() raises
OSError("no SD card"), as the C module does, and code that tries a card and
carries on without one (PortalBase does) runs as with no card.
"""

import _simcard


class SDCard:
    def __init__(self, bus, cs, baudrate=8000000):
        if not _simcard.present():
            raise OSError("no SD card")
        _simcard.open()  # the card's image, filled from the host's /.sdcard folder
        self._deinited = False

    def count(self):
        """The card's size in 512-byte blocks."""
        return _simcard.count()

    def readblocks(self, start_block, buf):
        _simcard.readblocks(start_block, buf)

    def writeblocks(self, start_block, buf):
        _simcard.writeblocks(start_block, buf)

    def sync(self):
        pass

    def deinit(self):
        self._deinited = True
