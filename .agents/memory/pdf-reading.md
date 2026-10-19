---
name: PDF reading safeguards
description: Encrypted PDFs can look corrupt; PDF drawing order can misassociate table headings and dates.
---

Check PDF password protection before treating page-loading or compressed-object errors as document corruption.

**Why:** An encrypted upload produced MuPDF corrupt-object-stream and missing-page errors, while Poppler reported an incorrect password and PyMuPDF confirmed that a password was required.

**How to apply:** Check `needs_pass` early. If protected, request a first-page image or an unlocked copy rather than repeating extraction or asking for a password in chat.

Financial table columns must follow visual coordinates, not the PDF content-stream order.

**Why:** A readable capital-call statement drew its transaction date before its due date internally, despite the opposite visual column order. Plain text and the library's table reader both paired the wrong date with the transaction; an instruction to the model was insufficient.

**How to apply:** Use positioned text with top-to-bottom lines and left-to-right cells for statement tables. Verify transaction dates against the rendered page, not merely the extracted text. Keep capital paid separate from NAV and preserve missing valuations as unavailable.
