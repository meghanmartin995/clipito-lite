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

  it('dice que se guardan la IP y el navegador de quien firma como prueba, y hasta cuándo', () => {
    const [es, en] = html.split('<article data-lang="en"');
    expect(es).toContain('la dirección IP y el navegador (User-Agent) de quien firma');
    expect(es).toContain('Se borran con el envío: 7 días después de la respuesta, o a los 30 días si no hay respuesta.');
    expect(en).toContain('the IP address and browser (User-Agent) of the signer');
    expect(en).toContain('They are deleted with the send: 7 days after the answer, or after 30 days if there is no answer.');
  });
});
