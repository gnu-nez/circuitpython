import time
class A:
    @property
    def v(self):
        time.sleep(0.01)
        return 42
print("prop", A().v)
