import time, alarm
# (A wall-clock time: up to 0.15 s long is the machine's load, and prints as meant; short of it by more than
# rounding (ended early) prints what it was, and fails.)
def at(t, want):
    return want if -0.05 <= t - want <= 0.15 else round(t, 2)
t0 = time.monotonic()
a = alarm.time.TimeAlarm(monotonic_time=t0 + 0.3)
r = alarm.light_sleep_until_alarms(a)
print("slept", at(time.monotonic() - t0, 0.3), r is a, alarm.wake_alarm is a)
