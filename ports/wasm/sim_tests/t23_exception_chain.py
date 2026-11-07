# Exception chaining, as CircuitPython's full builds have it.
try:
    try:
        1 / 0
    except ZeroDivisionError as e:
        raise ValueError("wrapped") from e
except ValueError as e:
    print("cause", type(e.__cause__).__name__)
