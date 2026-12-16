import { describe, expect, test, vi } from 'vitest';
import { copyLink } from './copy-link.js';

const LINK = 'https://lite.clipito.app/firmar/#SIGNER';

/* A browser with the clipboard calls given; ClipboardItem keeps what it is given, so the test can read the text it resolves to. */
function browser({ write, writeText, execCommand = vi.fn(() => false), item = true } = {}) {
  class ClipboardItem { constructor(data) { this.data = data; } }
  const env = {
    navigator: { clipboard: { write, writeText } },
    ClipboardItem: item ? ClipboardItem : undefined,
    Blob,
    document,
  };
  document.execCommand = execCommand;
  return env;
}
const textOf = async item => (await item.data['text/plain']).text();

describe('copyLink', () => {
  test('writes a ClipboardItem at once, with the link still on its way', async () => {
    let written;
    const write = vi.fn(async ([item]) => { written = await textOf(item); });
    let deliver;
    const env = browser({ write, writeText: vi.fn() });
    const done = copyLink(new Promise(resolve => { deliver = resolve; }), { env });
    expect(write).toHaveBeenCalledTimes(1); // inside the click: before the link exists
    deliver(LINK);
    expect(await done).toBe(true);
    expect(written).toBe(LINK);
    expect(env.navigator.clipboard.writeText).not.toHaveBeenCalled();
  });

  test('without ClipboardItem it uses writeText once the link exists', async () => {
    const writeText = vi.fn(async () => {});
    expect(await copyLink(Promise.resolve(LINK), { env: browser({ write: vi.fn(), writeText, item: false }) })).toBe(true);
    expect(writeText).toHaveBeenCalledWith(LINK);
  });

  test('if write refuses the promise, writeText gets the link', async () => {
    const writeText = vi.fn(async () => {});
    const write = vi.fn(async () => { throw new DOMException('no', 'NotAllowedError'); });
    expect(await copyLink(LINK, { env: browser({ write, writeText }) })).toBe(true);
    expect(writeText).toHaveBeenCalledWith(LINK);
  });

  test('if both fail it selects the field and uses execCommand', async () => {
    const field = document.createElement('input');
    field.value = LINK;
    document.body.appendChild(field);
    let selected = '';
    const execCommand = vi.fn(() => { selected = field.value.slice(field.selectionStart, field.selectionEnd); return true; });
    const fail = vi.fn(async () => { throw new Error('denied'); });
    expect(await copyLink(LINK, { field: () => field, env: browser({ write: fail, writeText: fail, execCommand }) })).toBe(true);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(selected).toBe(LINK);
    field.remove();
  });

  test('without a visible field execCommand copies from a hidden one it removes after', async () => {
    let copied = '';
    const execCommand = vi.fn(() => { copied = document.activeElement.value; return true; });
    const fail = vi.fn(async () => { throw new Error('denied'); });
    expect(await copyLink(LINK, { env: browser({ write: fail, writeText: fail, execCommand }) })).toBe(true);
    expect(copied).toBe(LINK);
    expect(document.querySelector('textarea')).toBeNull();
  });

  test('says false when nothing takes it', async () => {
    const fail = vi.fn(async () => { throw new Error('denied'); });
    expect(await copyLink(LINK, { env: browser({ write: fail, writeText: fail }) })).toBe(false);
  });

  test('a send that failed (no link) copies nothing', async () => {
    const write = vi.fn(async ([item]) => { await item.data['text/plain']; });
    const writeText = vi.fn();
    const execCommand = vi.fn();
    expect(await copyLink(Promise.resolve(null), { env: browser({ write, writeText, execCommand }) })).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
    expect(execCommand).not.toHaveBeenCalled();
  });
});
