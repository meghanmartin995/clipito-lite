import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const html = readFileSync(resolve(__dirname, 'privacidad.html'), 'utf8');

describe('política de privacidad', () => {
  it('dice el responsable y el correo de contacto, en español y en inglés', () => {
    const [es, en] = html.split('<article data-lang="en"');
    for (const part of [es, en]) {
      expect(part).toContain('Meghan Martin');
      expect(part.split('meghanxmartin@gmail.com')).toHaveLength(3);
    }
    expect(html).not.toMatch(/(Contacto|Contact|escribe a|write to):? \[pendiente\]/);
  });
});
