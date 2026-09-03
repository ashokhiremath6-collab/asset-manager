import sys
from pathlib import Path

import fitz


pdf_path = Path(sys.argv[1])
output_dir = Path(".agents/outputs/dbs-statement")
output_dir.mkdir(parents=True, exist_ok=True)

document = fitz.open(pdf_path)
print(f"pages={document.page_count}")
for index, page in enumerate(document):
    text = page.get_text()
    if any(term.lower() in text.lower() for term in ("Your Total Asset", "Portfolio Details", "Alternatives Fund")):
        print(f"page={index + 1}")
        print(text[:4000])
        pixmap = page.get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
        pixmap.save(output_dir / f"page-{index + 1}.png")