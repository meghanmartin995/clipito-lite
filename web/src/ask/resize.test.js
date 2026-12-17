import { describe, expect, test, vi } from 'vitest';
import { setupThreadResize } from './resize.js';

describe('the chat grabber', () => {
  test('dragged nearly shut, the chat folds instead of leaving an empty strip', () => {
    document.body.innerHTML = '<div class="ask"><div class="askpanel"><button class="convo-fold"></button><div class="askthread"></div></div></div>';
    const thread = document.querySelector('.askthread');
    let h = 300;
    thread.getBoundingClientRect = () => ({ height: h });
    const fold = vi.fn();
    document.querySelector('.convo-fold').addEventListener('click', fold);
    setupThreadResize(document);
    const grip = document.querySelector('.askgrip');
    grip.dispatchEvent(new MouseEvent('pointerdown', { clientY: 100, bubbles: true }));
    h = 40;
    grip.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    expect(fold).toHaveBeenCalledTimes(1);
    expect(thread.style.height).toBe('');
  });
  test('a taller drag keeps its height', () => {
    document.body.innerHTML = '<div class="ask"><div class="askpanel"><button class="convo-fold"></button><div class="askthread"></div></div></div>';
    const thread = document.querySelector('.askthread');
    thread.getBoundingClientRect = () => ({ height: 200 });
    const fold = vi.fn();
    document.querySelector('.convo-fold').addEventListener('click', fold);
    setupThreadResize(document);
    const grip = document.querySelector('.askgrip');
    grip.dispatchEvent(new MouseEvent('pointerdown', { clientY: 100, bubbles: true }));
    grip.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    expect(fold).not.toHaveBeenCalled();
  });
});
