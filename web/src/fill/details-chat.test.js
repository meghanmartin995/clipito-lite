import { describe, expect, test } from 'vitest';
import { labeledDetails, readDetails, roleIn } from './details-chat.js';

describe('details typed in the box', () => {
  test('one detail answers the question asked', () => {
    expect(readDetails('Ana Ruiz Gil', 'name')).toEqual({ values: { name: 'Ana Ruiz Gil' }, bad: [] });
    expect(readDetails('12345678z', 'dni')).toEqual({ values: { dni: '12345678Z' }, bad: [] });
    expect(readDetails('Calle Mayor 3, 28013 Madrid', 'address')).toEqual({ values: { address: 'Calle Mayor 3, 28013 Madrid' }, bad: [] });
    expect(readDetails('ana@correo.es', 'email').values).toEqual({ email: 'ana@correo.es' });
  });

  test('a DNI with the wrong letter or a question is no answer', () => {
    expect(readDetails('12345678A', 'dni')).toEqual({ values: {}, bad: ['dni'] });
    expect(readDetails('¿para qué lo quieres?', 'name')).toEqual({ values: {}, bad: [] });
  });

  test('several details in one message, with or without labels', () => {
    expect(readDetails('Ana Ruiz, 12345678Z, Calle Mayor 3, 28013 Madrid', 'name').values)
      .toEqual({ name: 'Ana Ruiz', dni: '12345678Z', address: 'Calle Mayor 3, 28013 Madrid' });
    expect(labeledDetails('Soy el arrendatario. Nombre Ana Ruiz, DNI 12345678Z, domicilio Calle Mayor 3, Madrid').values)
      .toEqual({ name: 'Ana Ruiz', dni: '12345678Z', address: 'Calle Mayor 3, Madrid' });
    expect(labeledDetails('me llamo Ana Ruiz y mi correo es ana@correo.es').values).toEqual({ name: 'Ana Ruiz', email: 'ana@correo.es' });
  });

  test('the role the person names', () => {
    expect(roleIn('Soy el arrendatario. Nombre Ana')).toBe('arrendatario');
    expect(roleIn('Nombre Ana')).toBe('');
  });
});
