import storage
storage.remount("/", readonly=False)      # so code.py can leave a marker that outlives the reset
print("boot.py ran")
