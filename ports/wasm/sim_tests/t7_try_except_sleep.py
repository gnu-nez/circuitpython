import time
def f():
    try:
        time.sleep(0.01)
        raise ValueError("x")
    except ValueError as e:
        return "caught " + str(e)
print(f())
