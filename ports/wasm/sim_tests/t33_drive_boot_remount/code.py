# boot.py gave CIRCUITPY to code: it can write, rename and remove.
import os
import storage

print("readonly:", storage.getmount("/").readonly)
with open("/t33.txt", "w") as f:
    f.write("saved")
os.rename("/t33.txt", "/t33b.txt")
print("wrote and renamed:", open("/t33b.txt").read())
os.remove("/t33b.txt")
print("removed:", "t33b.txt" not in os.listdir("/"))
