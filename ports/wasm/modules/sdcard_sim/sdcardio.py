# SPDX-License-Identifier: MIT
"""sdcardio for the simulator: an SD card whose files are a folder on the drive.

The card is in the slot when the drive has a folder /.sdcard (the page, MCP
or a test puts files there); SDCard() then succeeds, and
storage.mount(storage.VfsFat(card), "/sd") shows its files at /sd, as on a
board.  With no such folder the slot is empty: SDCard() raises
OSError("no SD card"), as the C module does, and code that tries a card and
carries on without one (PortalBase does) runs as with no card.
"""

import os

CARD_FOLDER = "/.sdcard"


def _card_present():
    try:
        return (os.stat(CARD_FOLDER)[0] & 0x4000) != 0
    except OSError:
        return False


class SDCard:
    def __init__(self, bus, cs, baudrate=8000000):
        if not _card_present():
            raise OSError("no SD card")
        self._sim_root = CARD_FOLDER        # storage.VfsFat mounts this folder
        self._deinited = False

    def count(self):
        """The card's size in 512-byte blocks (a 2 GB card)."""
        return 4194304

    def readblocks(self, start_block, buf):
        raise OSError("raw block access isn't simulated: mount the card with storage.VfsFat")

    def writeblocks(self, start_block, buf):
        raise OSError("raw block access isn't simulated: mount the card with storage.VfsFat")

    def sync(self):
        pass

    def deinit(self):
        self._deinited = True
