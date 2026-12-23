# ESP32-S2 deep-sleep rules, with the same errors as the real port.
import alarm, board
for label, make in (
    ("edge", lambda: alarm.pin.PinAlarm(board.BUTTON_A, value=False, edge=True)),
    ("non-RTC pin", lambda: alarm.exit_and_deep_sleep_until_alarms(alarm.pin.PinAlarm(board.SDA, value=True))),
    ("2 low + 2 high", lambda: alarm.exit_and_deep_sleep_until_alarms(
        alarm.pin.PinAlarm(board.BUTTON_A, value=False), alarm.pin.PinAlarm(board.BUTTON_B, value=False),
        alarm.pin.PinAlarm(board.BUTTON_C, value=True), alarm.pin.PinAlarm(board.BUTTON_D, value=True))),
):
    try:
        make()
    except ValueError as e:
        print(label + ":", e)
print("sleep_memory", len(alarm.sleep_memory))
