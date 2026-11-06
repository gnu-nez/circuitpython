# Three boots: two deep sleeps on a TimeAlarm; sleep_memory counts boots.
import time, alarm, microcontroller
n = alarm.sleep_memory[0] + 1
alarm.sleep_memory[0] = n
w = alarm.wake_alarm
print("boot", n, microcontroller.cpu.reset_reason, type(w).__name__ if w else None)
if n < 3:
    alarm.exit_and_deep_sleep_until_alarms(alarm.time.TimeAlarm(monotonic_time=time.monotonic() + 0.2))
print("done")
