export const PROPERTY_DOCUMENT_MAX_MB = 100;
export const PROPERTY_DOCUMENT_MAX_BYTES = PROPERTY_DOCUMENT_MAX_MB * 1024 * 1024;
export const PROPERTY_DOCUMENT_SIZE_ERROR =
  `Property documents must be ${PROPERTY_DOCUMENT_MAX_MB} MB or smaller. For larger files, use Add cloud link.`;
