# Make-level settings (the Makefile includes this before py/py.mk and extmod/extmod.mk).

# Readline (shared/readline: the Makefile adds its sources)
MICROPY_USE_READLINE = 1

# Not built (extmod/extmod.mk adds each when it is 1).  FAT is built: the
# Makefile sets MICROPY_VFS_FAT with CIRCUITPY's drive and names the sources.
MICROPY_PY_SSL = 0
MICROPY_PY_BTREE = 0
MICROPY_VFS_LFS1 = 0
MICROPY_VFS_LFS2 = 0

# CircuitPython mode
CFLAGS += -DCIRCUITPY=1
CIRCUITPY_MESSAGE_COMPRESSION_LEVEL = 0
# ulab: set in the Makefile (on unless a board turns it off).
