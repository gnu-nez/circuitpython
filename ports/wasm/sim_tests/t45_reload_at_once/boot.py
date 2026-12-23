import storage
storage.remount("/", readonly=False)      # so code.py can leave a file for its second run
