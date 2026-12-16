/* The fit of the signer's signature to the line of the sender's site, shared by /firmar/ (signer-page.js) and the app on a computer (index.js). */
import { findSignSpots, pageSize } from '../pdf/index.js';
import { captureError } from '../sentry.js';

/* The lines of the page of the sender's site and its size as it is seen, for the signature to fit that line; {} when they cannot be read.
   Only that page is read; its lines take the index of the page in the document. */
export async function lineOfSite(pages, at) {
  const page = at ? pages[at.page - 1] : null;
  if (!page) return {};
  try {
    const { lines } = await findSignSpots([page]);
    return { lines: lines.map(line => ({ ...line, page: at.page - 1 })), size: pageSize(page) };
  } catch (error) {
    captureError(error);
    return {};
  }
}
