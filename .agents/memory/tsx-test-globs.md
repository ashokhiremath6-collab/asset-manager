---
name: TSX test glob expansion
description: Why an unexpanded shell glob does not imply the unit tests were skipped.
---

When diagnosing test coverage, check what the test runner actually discovers. The shell may leave a double-star glob untouched, but tsx expands that pattern itself and can still run test files at the top of the directory.

**Why:** A shell-only glob check led to the incorrect conclusion that the standard unit command skipped the import tests. Running the command showed that tsx did discover them. The real gap was missing end-to-end cases, not test discovery.

**How to apply:** Inspect actual runner output and test counts before changing the test command or citing skipped tests as a root cause.