import { describe, expect, test } from 'vitest';
import { commandKind, replyKind } from './replies.js';

describe('commandKind', () => {
  test('a request to the app is a command, never a detail', () => {
    expect(commandKind('rellénalo y fírmalo')).toBe('fill');
    expect(commandKind('Rellénalo')).toBe('fill');
    for (const t of ['fírmalo', 'ahora descárgalo', 'pon la fecha', 'gira la página 2', 'Envíalo', 'vale, fírmalo', 'traduce el documento', 'borra la página 2'])
      expect(commandKind(t), t).toBe('other');
  });
  test('details and plain answers are not commands', () => {
    for (const t of ['Lucía Gómez Pardo', 'Calle Mayor 3, 28013 Madrid', '12345678Z', 'lucia@ejemplo.es', '600123456', 'Pons Martí', 'Abril Gómez', 'déjalo así', 'sí', ''])
      expect(commandKind(t), t).toBe('');
  });
  test('«déjalo así» still stops', () => {
    expect(replyKind('déjalo así')).toBe('stop');
  });
});
