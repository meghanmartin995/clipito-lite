/* Error catalog of the pdf module. Every failure carries a stable code and keeps its cause. */
export const PASSWORD_CANCELLED = 'password_cancelled';
export const DAMAGED = 'damaged';
export const NOT_PDF = 'not_pdf';
export const BAD_IMAGE = 'bad_image';
export const HEIC_UNSUPPORTED = 'heic_unsupported';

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
