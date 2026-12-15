import { describe, expect, test } from 'vitest';
import { createAskView, modelName } from './view.js';

const make = lang => {
  document.body.innerHTML = '<form id="askForm"><input id="askIn"><button class="go"></button></form><div id="askOut"></div>';
  return createAskView(document, { lang });
};

describe('ask view labels', () => {
  test('a model that is not Claude is the local model, in each language', () => {
    expect(modelName('qwen2.5:1.5b')).toBe('modelo local');
    expect(modelName('qwen2.5:1.5b', 'local model')).toBe('local model');
    expect(modelName('claude-haiku-5-5')).toBe('Claude Haiku 5.5');
    expect(modelName('')).toBe('');
    expect(make('es').aiTitle('qwen2.5:1.5b')).toBe('Responde una IA (modelo local). Puede equivocarse.');
    expect(make('en').aiTitle('qwen2.5:1.5b')).toBe('An AI (local model) answers. It can be wrong.');
  });

  test('the rules route has its title without AI in Spanish and English', () => {
    expect(make('es').aiTitle('claude-haiku-5-5', 'es', 'rules')).toBe('Planeado con reglas, sin IA.');
    expect(make('en').aiTitle(null, 'en', 'rules')).toBe('Planned by rules, no AI.');
  });

  test('the step bar says rules planned it, and goes back to IA with another route', () => {
    for (const [lang, label] of [['es', 'Reglas'], ['en', 'Rules']]) {
      const view = make(lang);
      view.showModel(null, 'rules');
      view.showSteps(1, 2);
      expect(document.querySelector('.agent .ai').textContent).toBe(label);
      view.hideSteps();
      view.showModel('claude-haiku-5-5', 'llm');
      view.showSteps(1, 2);
      expect(document.querySelector('.agent .ai').textContent).toBe('IA');
      view.hideSteps();
    }
  });
});
