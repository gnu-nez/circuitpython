import time
def gen():
    for i in range(3):
        time.sleep(0.01)
        yield i * i
print("gen", list(gen()))
