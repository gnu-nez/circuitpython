# re's match objects have groups(), span(), start() and end(), and re has sub(), as CircuitPython has
# wherever it has re (py/circuitpy_mpconfig.h ties them to CIRCUITPY_RE); here they were off, and a
# match object had only group() (adafruit_httpserver's routing, match.groups(), failed).
import re

m = re.match(r"(\w+)-(\d+)", "pin-13 high")
print(m.groups())
print(m.span(), m.span(1), m.start(2), m.end(2))
print(re.sub(r"\d", "#", "GP14 and GP15"))
print(re.sub(r"(\w)(\d)", lambda m: m.group(2) + m.group(1), "a1 b2"))
print(re.match("x", "y") is None)
