# The generic standard build (no BOARD): the variant's modules, and argparse (a board's firmware has no
# argparse; a board's manifest includes the variant's manifest.py, not this).
include("$(PORT_DIR)/variants/standard/manifest.py")
require("argparse")
