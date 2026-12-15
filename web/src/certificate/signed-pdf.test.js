import { describe, expect, test, vi } from 'vitest';

vi.mock('./certificate-store.js', () => ({ findStoredCertificate: async () => null, storeCertificate: async () => {}, forgetCertificate: async () => {} }));

describe('PDF firmado recordado', () => {
  test('solo se da para el mismo documento y la misma clave', async () => {
    const { rememberSignedPdf, findSignedPdf } = await import('./index.js');
    const bytes = new Uint8Array([1, 2, 3]);
    rememberSignedPdf({ docId: 'd1', key: 'k', bytes });
    expect(findSignedPdf('k', 'd1')).toBe(bytes);
    expect(findSignedPdf('k', 'd2')).toBeNull(); // another card with the same content
    expect(findSignedPdf('otra', 'd1')).toBeNull(); // the document changed
  });
});
