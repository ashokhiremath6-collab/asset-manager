type UploadedStatement = { buffer: Buffer };

// Request-local source identity. Never derive it from a decrypted/re-encoded
// PDF: qpdf may generate different document IDs on each unlock.
const originals = new WeakMap<UploadedStatement, Buffer>();

export function retainPmsStatementSource(file: UploadedStatement): void {
  if (!originals.has(file)) originals.set(file, file.buffer);
}

export function pmsStatementSource(file: UploadedStatement): Buffer {
  return originals.get(file) || file.buffer;
}
