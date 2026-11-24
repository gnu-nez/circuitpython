include("$(PORT_DIR)/variants/manifest.py")

# The libraries a board's firmware freezes are its own (each board's manifest.py, as its real firmware's
# FROZEN_MPY_DIRS: D35; the fidelity gate compares them): none here.  The generic build's set: manifest_generic.py.
