import time
def g():
    for i in range(3):
        try:
            time.sleep(0.01)
            if i == 1:
                raise KeyError(i)
        except KeyError as e:
            print("caught", e)
    return "done"
print(g())
