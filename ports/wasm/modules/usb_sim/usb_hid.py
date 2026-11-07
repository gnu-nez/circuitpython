# SPDX-License-Identifier: MIT
"""usb_hid for the simulator: the default keyboard, mouse and consumer control.

There's no USB host, so reports are kept (usb_hid._reports, newest last) for
tests and tools instead of being sent.  Same names as the C module.
"""

_reports = []


class Device:
    """A HID device (keyboard, mouse, consumer control...)."""

    def __init__(self, *, report_descriptor=b"", usage_page=1, usage=0, report_ids=(0,),
                 in_report_lengths=(0,), out_report_lengths=(0,), name=""):
        self.report_descriptor = report_descriptor
        self.usage_page, self.usage = usage_page, usage
        self._report_ids, self._in, self._out = tuple(report_ids), tuple(in_report_lengths), tuple(out_report_lengths)
        self._name = name
        self._last_received = None

    def send_report(self, report, report_id=None):
        rid = self._report_ids[0] if report_id is None else report_id
        _reports.append((self._name, rid, bytes(report)))
        del _reports[:-64]

    def get_last_received_report(self, report_id=None):
        return self._last_received

    def __repr__(self):
        return "<Device {}>".format(self._name)


Device.KEYBOARD = Device(usage_page=0x01, usage=0x06, report_ids=(1,), in_report_lengths=(8,), out_report_lengths=(1,), name="KEYBOARD")
Device.MOUSE = Device(usage_page=0x01, usage=0x02, report_ids=(2,), in_report_lengths=(4,), out_report_lengths=(0,), name="MOUSE")
Device.CONSUMER_CONTROL = Device(usage_page=0x0C, usage=0x01, report_ids=(3,), in_report_lengths=(2,), out_report_lengths=(0,), name="CONSUMER_CONTROL")

devices = (Device.KEYBOARD, Device.MOUSE, Device.CONSUMER_CONTROL)
_boot = 0


def enable(devs, boot_device=0):
    """Only allowed in boot.py on a board; accepted here."""
    global devices, _boot
    devices, _boot = tuple(devs), boot_device


def disable():
    global devices
    devices = ()


def get_boot_device():
    return _boot


def set_interface_name(name):
    pass
