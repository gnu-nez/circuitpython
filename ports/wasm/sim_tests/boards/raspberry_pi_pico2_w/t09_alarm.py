# alarm on the Pico 2 W (CircuitPython 11 turns it on for the RP2350): sleep_memory's 256 bytes, a light sleep
# that a TimeAlarm ends, and deep sleep's four pin slots.
import alarm, board, time
print("sleep_memory", len(alarm.sleep_memory))
t0 = time.monotonic()
woke = alarm.light_sleep_until_alarms(alarm.time.TimeAlarm(monotonic_time=time.monotonic() + 0.2))
print("light sleep", type(woke).__name__, round(time.monotonic() - t0, 1))
pins = (board.GP2, board.GP3, board.GP4, board.GP5, board.GP6)
try:
    alarm.exit_and_deep_sleep_until_alarms(*[alarm.pin.PinAlarm(p, value=False, pull=True) for p in pins])
except ValueError as e:
    print("five pin alarms:", e)
