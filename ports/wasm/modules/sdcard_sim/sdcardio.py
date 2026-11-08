# SPDX-License-Identifier: MIT
"""sdcardio for the simulator: no SD card is in the slot (yet).

SDCard() raises OSError("no SD card"), as the C module does when the slot is
empty, so code that tries a card and carries on without one (PortalBase
does) runs as on a board with no card.  A simulated card is a FUTURE-WORK item.
"""


class SDCard:
    def __init__(self, bus, cs, baudrate=8000000):
        raise OSError("no SD card")
