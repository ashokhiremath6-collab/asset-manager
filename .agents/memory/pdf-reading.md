---
name: Encrypted PDF diagnosis
description: Password-protected PDFs can look corrupt to text and image readers.
---

Check PDF password protection before treating page-loading or compressed-object errors as document corruption.

**Why:** An encrypted upload produced MuPDF corrupt-object-stream and missing-page errors, while Poppler reported an incorrect password and PyMuPDF confirmed that a password was required.

**How to apply:** Check `needs_pass` early. If protected, request a first-page image or an unlocked copy rather than repeating extraction or asking for a password in chat.
