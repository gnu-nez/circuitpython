# wasm_browser: the generic board

This folder is the generic builds' `BOARD` (the Makefile's default), and the Makefile needs it to
exist. The generic board has no files of its own here: its pins are
`common-hal/board/board_pins.c`, its display `board_display.c`, its settings the variant's
(`variants/standard/`, `variants/browser/`).

(It held `definition.json` and `magic.json`, the old page's description of the board, until
the code review removed them with that page: `REVIEW-FINDINGS.md`, R13.)
