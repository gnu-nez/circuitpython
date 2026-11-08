# sys.stdin, sys.stdout and sys.stderr, as every CircuitPython board has.
import sys
print("out", file=sys.stdout)
sys.stdout.write("written\n")
print("err", file=sys.stderr)
print(sys.stdin is not None)
