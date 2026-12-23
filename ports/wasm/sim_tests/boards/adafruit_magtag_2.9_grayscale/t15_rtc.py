# rtc: power-on time (2000-01-01, as an ESP32-S2 whose clock isn't set), then set it.
import rtc, time
r = rtc.RTC()
t = r.datetime
print("power-on", t.tm_year, t.tm_mon, t.tm_mday, t.tm_hour)
r.datetime = time.struct_time((2026, 11, 7, 12, 0, 0, 5, -1, -1))
t = time.localtime()
print("set", t.tm_year, t.tm_mon, t.tm_mday, t.tm_hour, t.tm_min)
print("time()", 1794052800 <= time.time() <= 1794052800 + 5)
