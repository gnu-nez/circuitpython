# CircuitPython's errno numbers (ENOENT 2, not WASI's 44), the traceback
# module (full builds have it), os.uname() naming the chip, and paths that
# ignore case, as CIRCUITPY's FAT does.
import errno, os, sys, traceback
try:
    open("/no/such/file.txt")
except OSError as e:
    print("ENOENT", e.errno, errno.ENOENT, e.errno == errno.ENOENT)
try:
    1 / 0
except ZeroDivisionError as e:
    err = e
    traceback.print_exception(err)
print("format_exception", traceback.format_exception(err)[-1].strip())
print("sysname is not the platform", os.uname().sysname != sys.platform or sys.platform == "")
with open("/SIM_TESTS/T25_ERRNO_TRACEBACK_CASE.PY") as f:
    print("case-insensitive open", f.readline().startswith("# CircuitPython"))
