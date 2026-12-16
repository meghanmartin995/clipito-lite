import '../test-support/test-env.js';
import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('../pdf/view.js', () => ({ mountPage: () => {} }));

const { createSignerView } = await import('./signer-view.js');
const { translate } = await import('./strings.js');

let root;
beforeEach(() => {
  document.body.innerHTML = '<div id="sgRoot"></div>';
  root = document.querySelector('#sgRoot');
});

describe('the privacy link of /firmar/', () => {
  test.each([
    ['es', '/privacidad', 'Privacidad'],
    ['en', '/privacidad?lang=en', 'Privacy'],
  ])('links the privacy policy in its language (%s)', (lang, href, label) => {
    const view = createSignerView({ root, t: translate(lang), lang, logo: '' });
    view.showLoading();
    const link = root.querySelector('.sg-head a.sg-priv');
    expect(link.getAttribute('href')).toBe(href);
    expect(link.textContent).toBe(label);
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  test('the link is in the header of the screens that show a problem', () => {
    const view = createSignerView({ root, t: translate('es'), lang: 'es', logo: '' });
    view.showProblem('not_found');
    expect(root.querySelector('.sg-head a.sg-priv')).not.toBeNull();
  });
});

describe('the consent line of /firmar/', () => {
  const page = { page: {}, size: { w: 100, h: 140 }, geo: {} };
  const show = lang => {
    const view = createSignerView({ root, t: translate(lang), lang, logo: '' });
    view.showDocument({ info: { senderName: 'Ana' }, pages: [page], blanks: [], spot: { page: 1, x: 50, y: 50 }, onSign: vi.fn(), onDecline: vi.fn(), afterSigned() {}, afterDeclined() {} });
  };

  test.each([
    ['es', 'Acepto firmar este documento de forma electrónica'],
    ['en', 'I agree to sign this document electronically'],
  ])('sits above Firmar, unticked, in her language (%s)', (lang, text) => {
    show(lang);
    const line = root.querySelector('label.sg-consent');
    expect(line.textContent).toBe(text);
    expect(line.querySelector('input[type="checkbox"]').checked).toBe(false);
    expect(line.nextElementSibling.id).toBe('sgDone');
  });
});
