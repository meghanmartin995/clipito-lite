import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createPanelView, createQuickView } from './view.js';
import { exportSteps } from './service.js';
import { NEED_P12, ON_MAC, ON_WINDOWS, STORED, REMEMBER_TOUCH, SIGN_TOUCH, USE_PASSWORD, PASSWORD } from './strings.js';

let root;
let ready;
const make = (platform = 'mac') => createPanelView(root, { platform, onReady: ok => ready(ok) });
const p12 = (name = 'ada.p12') => new File([new Uint8Array([1, 2, 3])], name);
const type = value => { const input = root.querySelector('#p12pw'); input.value = value; input.dispatchEvent(new Event('input')); };
const choose = file => {
  const input = root.querySelector('#p12');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change'));
};

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = document.querySelector('#root');
  ready = vi.fn();
});

describe('certificate panel view', () => {
  test('asks for a file and a password, and is not ready until it has both', () => {
    const view = make();
    view.show();
    expect(root.querySelector('#p12')).not.toBeNull();
    expect(root.querySelector('#p12pw').type).toBe('password');
    expect(ready).toHaveBeenLastCalledWith(false);
    choose(p12());
    expect(ready).toHaveBeenLastCalledWith(false);
    type('abc');
    expect(ready).toHaveBeenLastCalledWith(true);
    type('');
    expect(ready).toHaveBeenLastCalledWith(false);
    expect(view.current().file.name).toBe('ada.p12');
  });

  test('asks for a .p12 or .pfx when the name has another extension', () => {
    const view = make();
    view.show();
    choose(p12('foto.png'));
    expect(root.querySelector('#p12name b').textContent).toBe(NEED_P12);
    expect(view.current().file).toBeNull();
    type('abc');
    expect(ready).toHaveBeenLastCalledWith(false);
  });

  test('a .pfx is accepted and a dropped file is chosen', () => {
    const view = make();
    view.show();
    const box = root.querySelector('label.filebox');
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    drop.dataTransfer = { files: [p12('mio.pfx')] };
    box.dispatchEvent(drop);
    expect(view.current().file.name).toBe('mio.pfx');
  });

  test('a file given on open is already chosen', () => {
    const view = make();
    view.show({ file: p12('dropped.p12') });
    expect(root.textContent).toContain('dropped.p12');
    expect(view.current().file.name).toBe('dropped.p12');
  });

  test('with a saved certificate it shows it with Cambiar and only the password', () => {
    const view = make();
    view.show({ stored: { fileName: 'ada.p12', holder: 'Ada Prueba' } });
    expect(root.textContent).toContain('Ada Prueba');
    expect(root.textContent).toContain(STORED);
    expect(root.querySelector('#p12')).toBeNull();
    expect(root.querySelector('.certchg')).not.toBeNull();
    expect(ready).toHaveBeenLastCalledWith(false);
    type('abc');
    expect(ready).toHaveBeenLastCalledWith(true);
    expect(view.current()).toEqual({ file: null, password: 'abc', remember: false, touch: false });
  });

  test('Cambiar lets the person choose another file', () => {
    const view = make();
    view.show({ stored: { fileName: 'ada.p12', holder: 'Ada Prueba' } });
    root.querySelector('.certchg').click();
    expect(root.querySelector('#p12')).not.toBeNull();
    choose(p12('otro.p12'));
    expect(view.current().file.name).toBe('otro.p12');
  });

  test('shows the export steps of the platform first, and both', () => {
    for (const [platform, first, second] of [['mac', ON_MAC, ON_WINDOWS], ['windows', ON_WINDOWS, ON_MAC]]) {
      make(platform).show();
      const steps = root.querySelector('.certsteps');
      expect(steps.hidden).toBe(true);
      root.querySelector('.certhelp').click();
      expect(steps.hidden).toBe(false);
      expect(steps.textContent.indexOf(first)).toBeLessThan(steps.textContent.indexOf(second));
      for (const text of [...exportSteps('mac'), ...exportSteps('windows')]) expect(steps.textContent).toContain(text);
      root.querySelector('.certhelp').click();
      expect(steps.hidden).toBe(true);
    }
  });

  test('shows and clears an error line with a detail, and clears the password', () => {
    const view = make();
    view.show({ file: p12() });
    type('abc');
    view.showError('El certificado ha caducado', '2026-01-01');
    const line = root.querySelector('.certerr');
    expect(line.hidden).toBe(false);
    expect(line.textContent).toContain('El certificado ha caducado');
    expect(line.textContent).toContain('2026-01-01');
    view.clearError();
    expect(line.hidden).toBe(true);
    view.clearPassword();
    expect(root.querySelector('#p12pw').value).toBe('');
  });

  test('the text of the file name is not injected as HTML', () => {
    const view = make();
    view.show({ file: p12('<img src=x onerror=alert(1)>.p12') });
    expect(root.querySelector('img')).toBeNull();
  });

  test('without Touch ID there is no checkbox', () => {
    make().show({ file: p12() });
    expect(root.querySelector('#p12touch')).toBeNull();
    expect(root.textContent).not.toContain(REMEMBER_TOUCH);
  });

  test('with Touch ID the checkbox Recordar con Touch ID is ticked, and the person can untick it', () => {
    const view = make();
    view.show({ file: p12(), offerTouch: true });
    const box = root.querySelector('#p12touch');
    expect(box.closest('label').textContent).toBe(REMEMBER_TOUCH);
    expect(box.checked).toBe(true);
    type('abc');
    expect(view.current()).toMatchObject({ password: 'abc', remember: true, touch: false });
    box.checked = false;
    expect(view.current().remember).toBe(false);
  });

  test('a saved certificate with its key remembered asks no password, and Usar contraseña brings the field back', () => {
    const view = make();
    view.show({ stored: { fileName: 'ada.p12', holder: 'Ada Prueba' }, offerTouch: true, touch: true });
    expect(root.querySelector('#p12pw')).toBeNull();
    expect(root.querySelector('#p12touch')).toBeNull();
    expect(ready).toHaveBeenLastCalledWith(true);
    expect(view.current()).toEqual({ file: null, password: '', remember: false, touch: true });
    root.querySelector('.certpw').click();
    expect(root.querySelector('.certpw')).toBeNull();
    expect(root.querySelector('#p12pw')).not.toBeNull();
    expect(root.querySelector('#p12touch')).toBeNull(); // already remembered
    expect(ready).toHaveBeenLastCalledWith(false);
    type('abc');
    expect(view.current()).toEqual({ file: null, password: 'abc', remember: false, touch: false });
  });

  test('Cambiar on a remembered certificate offers the checkbox for the new file', () => {
    const view = make();
    view.show({ stored: { fileName: 'ada.p12', holder: 'Ada Prueba' }, offerTouch: true, touch: true });
    root.querySelector('.certchg').click();
    choose(p12('otro.p12'));
    expect(root.querySelector('#p12touch').checked).toBe(true);
    expect(view.current().touch).toBe(false);
  });
});

describe('certificate quick field', () => {
  const quick = opts => createQuickView(root, { x: 50, y: 50, holder: 'Ada Prueba', onSubmit: vi.fn(), onTouch: vi.fn(), onCancel: vi.fn(), ...opts });

  test('without a remembered key it is the password field', () => {
    quick();
    expect(root.querySelector('.certquick input[type=password]')).not.toBeNull();
    expect(root.querySelector('.certtouch')).toBeNull();
  });

  test('with a remembered key it is one Firmar con Touch ID button and Usar contraseña', () => {
    const onTouch = vi.fn();
    const onSubmit = vi.fn();
    const view = quick({ touch: true, onTouch, onSubmit });
    const form = root.querySelector('.certquick');
    expect(form.querySelector('input')).toBeNull();
    const button = form.querySelector('.certtouch');
    expect(button.textContent).toBe(SIGN_TOUCH);
    expect(button.querySelector('svg')).not.toBeNull();
    expect(form.querySelector('.certpw').textContent).toBe(USE_PASSWORD);
    button.click();
    expect(onTouch).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
    view.setBusy(true);
    expect(button.disabled).toBe(true);
    view.setBusy(false);
    form.querySelector('.certpw').click();
    const input = form.querySelector('input');
    expect(input.placeholder).toBe(PASSWORD);
    input.value = 'abc';
    input.dispatchEvent(new Event('input'));
    form.querySelector('button[type=submit]').click();
    expect(onSubmit).toHaveBeenCalledWith('abc', false);
    expect(onTouch).toHaveBeenCalledTimes(1);
  });

  test('when the key can be remembered, a fingerprint toggle after Firmar, on, sends remember with the password', () => {
    const onSubmit = vi.fn();
    quick({ offerTouch: true, onSubmit });
    const form = root.querySelector('.certquick');
    const toggle = form.querySelector('.certremember');
    expect(toggle.getAttribute('aria-label')).toBe('Recordar con Touch ID');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    const input = form.querySelector('input');
    input.value = 'abc';
    input.dispatchEvent(new Event('input'));
    form.querySelector('button[type=submit]').click();
    expect(onSubmit).toHaveBeenLastCalledWith('abc', true);
    toggle.click();
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    form.querySelector('button[type=submit]').click();
    expect(onSubmit).toHaveBeenLastCalledWith('abc', false);
  });

  test('Escape cancels the Touch ID button', () => {
    const onCancel = vi.fn();
    quick({ touch: true, onCancel });
    root.querySelector('.certtouch').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onCancel).toHaveBeenCalled();
  });

  test('usePassword switches to the password field', () => {
    const view = quick({ touch: true });
    view.usePassword();
    expect(root.querySelector('.certquick input[type=password]')).not.toBeNull();
  });
});
