/* Error catalog of the pdf module. Every failure carries a stable code and keeps its cause. */
export const PASSWORD_CANCELLED = 'password_cancelled';
export const DAMAGED = 'damaged';
export const NOT_PDF = 'not_pdf';
export const BAD_IMAGE = 'bad_image';
export const HEIC_UNSUPPORTED = 'heic_unsupported';
/* Conversion to PDF: the values are the error codes of POST /api/convert. */
export const FILE_TOO_LARGE = 'file_too_large';
export const UNSUPPORTED_TYPE = 'unsupported_type';
export const LIMIT_REACHED = 'limit_reached';
export const CONVERSION_FAILED = 'conversion_failed';
export const CONVERTER_UNAVAILABLE = 'converter_unavailable';

export class PdfError extends Error {
  constructor(code, message, cause) {
    super(message ?? code, cause === undefined ? undefined : { cause });
    this.name = 'PdfError';
    this.code = code;
  }
}

export const passwordCancelled = cause => new PdfError(PASSWORD_CANCELLED, 'Password cancelled', cause);
export const damaged = cause => new PdfError(DAMAGED, 'The PDF is damaged', cause);
export const notPdf = cause => new PdfError(NOT_PDF, 'The file is not a PDF', cause);
export const heicUnsupported = cause => new PdfError(HEIC_UNSUPPORTED, 'This browser cannot open .heic photos', cause);
export const badImage = cause => new PdfError(BAD_IMAGE, 'The image could not be read', cause);

const CONVERT_MESSAGES = {
  [FILE_TOO_LARGE]: 'The file is over the 20 MB limit',
  [UNSUPPORTED_TYPE]: 'This file type cannot be converted',
  [LIMIT_REACHED]: 'The daily conversion limit is reached',
  [CONVERSION_FAILED]: 'The file could not be converted',
  [CONVERTER_UNAVAILABLE]: 'The converter is not responding',
};

export const CONVERT_CODES = Object.keys(CONVERT_MESSAGES);
export const convertError = (code, cause) => new PdfError(code, CONVERT_MESSAGES[code], cause);
