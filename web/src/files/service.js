/* Saved files: from the open document to the stored record and back. Pure, no imports. */
const copy = value => JSON.parse(JSON.stringify(value));

/* The savable fields of a document: pages with what was added to them, fills, edits, stage and my signature. */
export function recordOf(doc) {
  const pages = (doc.pages ?? []).filter(p => p.src).map(({ id, rot, src, n, adds }) => ({ id, rot, src, n, adds: copy(adds ?? []) }));
  return {
    pages,
    sources: [...new Set(pages.map(p => p.src))],
    fills: doc.fills ?? {},
    pdfEdits: doc.pdfEdits ?? {},
    filledOnce: Boolean(doc.filledOnce),
    filledAt: doc.filledAt ?? null,
    stage: doc.stage,
    mine: doc.mine,
    signedAt: doc.signedAt ?? null,
    side: doc.side ?? '',
    signedOnce: Boolean(doc.signedOnce),
    // the guided fill of #224: its state (asking, done, stopped) and the side the person chose, so a reload does not ask again
    guide: doc.guide || (doc.guided ? 'asking' : ''),
    fieldSide: doc.fieldSide ?? '',
  };
}

/* The document fields of a stored record; a record from before these fields opens as it always did. */
export function docOf(record) {
  const filledOnce = Boolean(record.filledOnce);
  return {
    pages: record.pages,
    fills: record.fills ?? {},
    pdfEdits: record.pdfEdits ?? {},
    filledOnce,
    filledAt: record.filledAt ?? undefined,
    stage: record.stage ?? (filledOnce ? 'sign' : 'fill'),
    mine: record.mine ?? 'ghost',
    ...(record.signedAt ? { signedAt: record.signedAt } : {}),
    ...(record.side ? { side: record.side } : {}),
    ...(record.signedOnce ? { signedOnce: true } : {}),
    ...(record.guide ? { guide: record.guide } : {}),
    ...(record.fieldSide ? { fieldSide: record.fieldSide } : {}),
  };
}
