import time, alarm
t0 = time.monotonic()
a = alarm.time.TimeAlarm(monotonic_time=t0 + 0.3)
r = alarm.light_sleep_until_alarms(a)
print("slept", round(time.monotonic() - t0, 1), r is a, alarm.wake_alarm is a)
