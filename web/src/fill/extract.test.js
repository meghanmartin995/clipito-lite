import { describe, expect, test, vi } from 'vitest';
import { extractDatos, extractLocal, findDates, formatIban, kindOfLabel, nameIn, normalizeValue, validCif, validDni, validIban } from './extract.js';

/* Fake data only. Valid DNIs: 12345678Z 87654321X 11111111H 23456789D 45678901G; NIEs X1234567L Y7654321G; CIF B12345674.
   Valid IBANs: ES91 2100 0418 4502 0005 1332, ES79 2100 0813 6101 2345 6789, ES60 0049 1500 0512 3456 7892. */
const TODAY = new Date(2026, 11, 17);
const person = (party, extra = []) => [
  { id: `${party}_name`, label: 'Nombre y apellidos', party, kind: 'name' },
  { id: `${party}_dni`, label: 'DNI/NIE', party, kind: 'dni' },
  { id: `${party}_address`, label: 'Domicilio', party, kind: 'address' },
  ...extra.map(kind => ({ id: `${party}_${kind}`, label: kind, party, kind })),
];
const one = extra => person(undefined, extra).map(f => ({ ...f, id: f.id.replace('undefined_', ''), party: undefined }));
const run = (text, fields, opts = {}) => extractLocal(text, fields, { today: TODAY, ...opts });

describe('formats', () => {
  test('DNI, NIE and CIF with their check letter', () => {
    expect(validDni('12345678Z')).toBe(true);
    expect(validDni('12345678-z')).toBe(true);
    expect(validDni('12345678A')).toBe(false);
    expect(validDni('X1234567L')).toBe(true);
    expect(validCif('B12345674')).toBe(true);
    expect(validCif('B12345675')).toBe(false);
  });

  test('IBAN with its checksum, in groups of four', () => {
    expect(validIban('ES91 2100 0418 4502 0005 1332')).toBe(true);
    expect(validIban('ES91 2100 0418 4502 0005 1333')).toBe(false);
    expect(formatIban('es9121000418450200051332')).toBe('ES91 2100 0418 4502 0005 1332');
  });

  test('tidy values', () => {
    expect(normalizeValue('phone', '+34 600-12-34-56')).toBe('600 123 456');
    expect(normalizeValue('name', 'MARÍA DEL CARMEN LÓPEZ')).toBe('María del Carmen López');
    expect(normalizeValue('amount', '1.500,50 €')).toBe('1500,50');
    expect(normalizeValue('cp', '53000')).toBe(null);
    expect(normalizeValue('dni', '12345678a')).toBe(null);
  });

  test('dates in numbers, in words, «hoy» and «mañana»', () => {
    expect(findDates('17/12/2026').map(d => d.value)).toEqual(['17/12/2026']);
    expect(findDates('el 1 de enero de 2027 y el 3-2-27', TODAY).map(d => d.value)).toEqual(['01/01/2027', '03/02/2027']);
    expect(findDates('firmamos hoy, entra mañana', TODAY).map(d => d.value)).toEqual(['17/12/2026', '18/12/2026']);
    expect(findDates('el 5 de marzo', TODAY).map(d => d.value)).toEqual(['05/03/2027']);
    expect(findDates('31/02/2027')).toEqual([]);
  });

  test('kinds from labels', () => {
    expect(kindOfLabel('Correo electrónico')).toBe('email');
    expect(kindOfLabel('C.P.')).toBe('cp');
    expect(kindOfLabel('Fecha de inicio')).toBe('date');
    expect(kindOfLabel('Renta mensual (€)')).toBe('amount');
    expect(kindOfLabel('Matrícula')).toBe('other');
  });

  test('names', () => {
    expect(nameIn('hola! te paso: Juan Pérez García')).toBe('Juan Pérez García');
    expect(nameIn('Don José de la Fuente')).toBe('José de la Fuente');
    expect(nameIn('Inmobiliaria Sol Naciente S.L.')).toBe('Inmobiliaria Sol Naciente S.L.');
  });
});

describe('messy pastes, one person', () => {
  test('1. everything on one line, commas', () => {
    const r = run('Juan Pérez García, 12345678Z, C/ Mayor 5, 3ºB, 28013 Madrid, 600123456, juan.perez@example.com', one(['email', 'phone']));
    expect(r.values).toEqual({ name: 'Juan Pérez García', dni: '12345678Z', address: 'C/ Mayor 5, 3ºB, 28013 Madrid', email: 'juan.perez@example.com', phone: '600 123 456' });
    expect(r.unknown).toEqual([]);
  });

  test('2. lower case WhatsApp message, no commas', () => {
    const r = run('hola! soy ana ruiz lopez dni 87654321x vivo en calle de la paz 12 2 izq 46001 valencia mi movil 611 22 33 44', one(['phone', 'cp', 'city']));
    expect(r.values.name).toBe('Ana Ruiz Lopez');
    expect(r.values.dni).toBe('87654321X');
    expect(r.values.address).toBe('Calle de la Paz 12 2 Izq');
    expect(r.values.cp).toBe('46001');
    expect(r.values.city).toBe('Valencia');
    expect(r.values.phone).toBe('611 223 344');
  });

  test('3. labelled lines in any order', () => {
    const text = 'Teléfono: +34 622 33 44 55\nDNI: 11111111-H\nNombre: Lucía Gómez Martín\nDirección: Avda. de América 40, 28028 Madrid\nEmail: LUCIA.GOMEZ@EXAMPLE.ES';
    const r = run(text, one(['phone', 'email']));
    expect(r.values).toEqual({ name: 'Lucía Gómez Martín', dni: '11111111H', address: 'Avda. de América 40, 28028 Madrid', email: 'lucia.gomez@example.es', phone: '622 334 455' });
  });

  test('4. a CP and city field take them out of the address', () => {
    const r = run('Pedro Sánchez Ruiz 23456789D Plaza España 3, 41001 Sevilla', one(['cp', 'city', 'province']));
    expect(r.values.address).toBe('Plaza España 3');
    expect(r.values.cp).toBe('41001');
    expect(r.values.city).toBe('Sevilla');
    expect(r.values.province).toBe('Sevilla');
  });

  test('5. an IBAN with spaces and the words around it', () => {
    const r = run('Marta Vidal\niban ES91 2100 0418 4502 0005 1332 gracias', one(['iban']));
    expect(r.values.iban).toBe('ES91 2100 0418 4502 0005 1332');
    expect(r.values.name).toBe('Marta Vidal');
  });

  test('6. a NIE and a foreign phone', () => {
    const r = run('John Smith, NIE X-1234567-L, tel +44 7700 900123, Paseo de Gracia 21, 08007 Barcelona', one(['phone']));
    expect(r.values.dni).toBe('X1234567L');
    expect(r.values.phone).toBe('+447700900123');
    expect(r.values.address).toBe('Paseo de Gracia 21, 08007 Barcelona');
  });

  test('7. a DNI with a wrong letter is not filled, it is a warning', () => {
    const r = run('Luis Mora 12345678A', one([]));
    expect(r.values.dni).toBeUndefined();
    expect(r.warnings).toEqual([{ id: 'dni', kind: 'dni', value: '12345678A', reason: 'letter' }]);
    expect(r.unknown).toContain('dni');
  });

  test('8. a company with a CIF', () => {
    const fields = [{ id: 'razon', label: 'Razón social', kind: 'name' }, { id: 'cif', label: 'CIF' }, { id: 'dom', label: 'Domicilio social' }];
    const r = run('Inmobiliaria Sol Naciente S.L. – CIF B12345674 – Calle Alcalá 100, 28009 Madrid', fields);
    expect(r.values).toEqual({ razon: 'Inmobiliaria Sol Naciente S.L.', cif: 'B12345674', dom: 'Calle Alcalá 100, 28009 Madrid' });
  });

  test('9. «vive en» without a street word', () => {
    const r = run('Se llama Carmen Ortiz, vive en Gran Vía 7 4ºA, 28013 Madrid', one([]));
    expect(r.values.address).toBe('Gran Vía 7 4ºA, 28013 Madrid');
    expect(r.values.name).toBe('Carmen Ortiz');
  });

  test('10b. all in capitals over several lines', () => {
    const r = run('JUAN PEREZ GARCIA\nDNI 12345678-Z\nC/ MAYOR Nº 5 PISO 3 PUERTA 2\n28013 MADRID\n600 12 34 56', one(['phone']));
    expect(r.values).toEqual({ name: 'Juan Perez Garcia', dni: '12345678Z', address: 'C/ Mayor Nº 5 Piso 3 Puerta 2, 28013 Madrid', phone: '600 123 456' });
  });

  test('10c. a chatty message with an emoji', () => {
    const r = run('Hola!! Te paso mis datos 😊 Me llamo Irene Castro, mi DNI es 45678901G y vivo en Avenida del Puerto 33, 3º, 46023 Valencia. Mi correo irene.c@example.com', one(['email', 'city']));
    expect(r.values).toEqual({ name: 'Irene Castro', dni: '45678901G', address: 'Avenida del Puerto 33, 3º, 46023', city: 'Valencia', email: 'irene.c@example.com' });
  });

  test('10. a free field by its own label', () => {
    const fields = [{ id: 'mat', label: 'Matrícula' }, { id: 'name', label: 'Nombre' }];
    const r = run('Nombre: Raúl Pastor\nMatrícula: 1234 BCD', fields);
    expect(r.values).toEqual({ mat: '1234 BCD', name: 'Raúl Pastor' });
  });
});

describe('dates and amounts by what is around them', () => {
  const lease = [
    { id: 'start', label: 'Fecha de inicio' }, { id: 'end', label: 'Fecha de fin' },
    { id: 'rent', label: 'Renta mensual' }, { id: 'deposit', label: 'Fianza' },
  ];

  test('11. «desde … hasta …», rent and deposit in any order', () => {
    const r = run('fianza 1.500€ y la renta 750 € al mes, desde el 1 de enero de 2027 hasta el 31/12/2027', lease);
    expect(r.values).toEqual({ start: '01/01/2027', end: '31/12/2027', rent: '750', deposit: '1500' });
  });

  test('12. amounts without the euro sign after a money word', () => {
    const r = run('renta: 820,50 | fianza: 1641', lease);
    expect(r.values.rent).toBe('820,50');
    expect(r.values.deposit).toBe('1641');
  });

  test('13. «hoy» fills a plain date field', () => {
    const r = run('firmamos hoy', [{ id: 'f', label: 'Fecha' }]);
    expect(r.values.f).toBe('17/12/2026');
  });

  test('14. a date of birth is not taken as another date', () => {
    const fields = [{ id: 'birth', label: 'Fecha de nacimiento' }, { id: 'start', label: 'Fecha de inicio' }];
    const r = run('nació el 3/4/1990, empieza el 1/2/2027', fields);
    expect(r.values).toEqual({ birth: '03/04/1990', start: '01/02/2027' });
  });

  test('15. a phone is no amount and no date', () => {
    const r = run('600.123.456 renta 700€', [{ id: 'phone', label: 'Teléfono' }, { id: 'rent', label: 'Renta' }, { id: 'date', label: 'Fecha' }]);
    expect(r.values).toEqual({ phone: '600 123 456', rent: '700' });
  });
});

describe('several people', () => {
  const lease = [...person('arrendador'), ...person('arrendatario', ['phone'])];

  test('16. «arrendador … / arrendataria …» on one line', () => {
    const r = run('arrendador Juan Pérez 12345678Z c/ Sol 1 28001 Madrid / arrendataria Ana Ruiz 87654321X calle Luna 2, 28002 Madrid tlf 655443322', lease);
    expect(r.values.arrendador_name).toBe('Juan Pérez');
    expect(r.values.arrendador_dni).toBe('12345678Z');
    expect(r.values.arrendador_address).toBe('C/ Sol 1, 28001 Madrid');
    expect(r.values.arrendatario_name).toBe('Ana Ruiz');
    expect(r.values.arrendatario_dni).toBe('87654321X');
    expect(r.values.arrendatario_address).toBe('Calle Luna 2, 28002 Madrid');
    expect(r.values.arrendatario_phone).toBe('655 443 322');
    expect(r.parties.arrendatario).toMatchObject({ name: 'Ana Ruiz', dni: '87654321X', phone: '655 443 322' });
  });

  test('17. «yo: …, el inquilino: …» with her side given', () => {
    const fields = [...person('propietario'), ...person('inquilino')];
    const r = run('yo: María López 11111111H, calle Real 3, 37001 Salamanca; el inquilino: Pablo Gil 23456789D, plaza Mayor 9, 37002 Salamanca', fields, { mine: 'propietario' });
    expect(r.values.propietario_name).toBe('María López');
    expect(r.values.propietario_dni).toBe('11111111H');
    expect(r.values.inquilino_name).toBe('Pablo Gil');
    expect(r.values.inquilino_dni).toBe('23456789D');
    expect(r.values.inquilino_address).toBe('Plaza Mayor 9, 37002 Salamanca');
  });

  test('18. synonyms: the text says «inquilina», the document «arrendatario»', () => {
    const r = run('Datos de la inquilina:\nNombre: Sara Molina\nDNI 45678901G\n\nDatos del casero:\nNombre: Tomás Rey\nDNI 98765432M', lease);
    expect(r.values.arrendatario_name).toBe('Sara Molina');
    expect(r.values.arrendatario_dni).toBe('45678901G');
    expect(r.values.arrendador_name).toBe('Tomás Rey');
    expect(r.values.arrendador_dni).toBe('98765432M');
  });

  test('19. «Nombre del comprador: …» lines name their party', () => {
    const fields = [...person('vendedor'), ...person('comprador')];
    const r = run('Nombre del vendedor: Luis Prieto\nDNI vendedor: 12345678Z\nNombre del comprador: Eva Sanz\nDNI comprador: 87654321X', fields);
    expect(r.values.vendedor_name).toBe('Luis Prieto');
    expect(r.values.vendedor_dni).toBe('12345678Z');
    expect(r.values.comprador_name).toBe('Eva Sanz');
    expect(r.values.comprador_dni).toBe('87654321X');
  });

  test('20. no party words: two people in the order of the document', () => {
    const r = run('Juan Pérez 12345678Z\nAna Ruiz 87654321X', lease);
    expect(r.values.arrendador_name).toBe('Juan Pérez');
    expect(r.values.arrendatario_name).toBe('Ana Ruiz');
    expect(r.values.arrendatario_dni).toBe('87654321X');
  });

  test('21. one person, no party words: her own side', () => {
    const r = run('Rosa Blanco 45678901G', lease, { mine: 'arrendatario' });
    expect(r.values.arrendatario_name).toBe('Rosa Blanco');
    expect(r.values.arrendador_name).toBeUndefined();
  });

  test('22. details before the first party word go to the side not named', () => {
    const r = run('Clara Núñez 11111111H, calle Olmo 4, 50001 Zaragoza. El inquilino es Hugo Ferrer 23456789D', lease);
    expect(r.values.arrendador_name).toBe('Clara Núñez');
    expect(r.values.arrendatario_name).toBe('Hugo Ferrer');
    expect(r.values.arrendatario_dni).toBe('23456789D');
  });

  test('23. lease terms with no party go anywhere in the text', () => {
    const fields = [...lease, { id: 'rent', label: 'Renta mensual' }, { id: 'start', label: 'Fecha de inicio' }];
    const r = run('arrendador Juan Pérez 12345678Z / inquilina Ana Ruiz 87654321X. Renta 900 €, entra el 1/2/2027', fields);
    expect(r.values.rent).toBe('900');
    expect(r.values.start).toBe('01/02/2027');
  });

  test('24. an empty paste fills nothing', () => {
    const r = run('   ', lease);
    expect(r.values).toEqual({});
    expect(r.unknown).toHaveLength(lease.length);
  });
});

describe('with the model', () => {
  const fields = [
    { id: 'name', label: 'Nombre', kind: 'name' }, { id: 'dni', label: 'DNI', kind: 'dni' },
    { id: 'job', label: 'Profesión' }, { id: 'plate', label: 'Matrícula' },
  ];

  test('25. the model fills what the rules missed; checked formats stay local; invented names are dropped', async () => {
    const askApi = vi.fn(async (text, list) => {
      const id = label => list.find(f => f.label === label).id;
      return { ok: true, values: { [id('Profesión')]: 'Enfermera', [id('Matrícula')]: '9999 ZZZ', [id('Nombre')]: 'Laura Campos' } };
    });
    const r = await extractDatos('laura campos, 12345678Z, trabaja de enfermera', fields, { askApi, today: TODAY });
    expect(r.values).toEqual({ name: 'Laura Campos', dni: '12345678Z', job: 'Enfermera', plate: '9999 ZZZ' });
    expect(askApi).toHaveBeenCalledTimes(1);
    const [, list] = askApi.mock.calls[0];
    expect(list.map(f => f.field)).toEqual(['name', 'text', 'text']);
    expect(list.every(f => /^f\d+$/.test(f.id))).toBe(true);
  });

  test('26. a wrong DNI from the model is not taken; a name not in the text is not taken', async () => {
    const askApi = async (text, list) => ({ ok: true, values: Object.fromEntries(list.map(f => [f.id, f.field === 'dni' ? '12345678A' : f.field === 'name' ? 'Pepe Inventado' : 'x'])) });
    const r = await extractDatos('una persona sin datos claros', fields, { askApi, today: TODAY });
    expect(r.values.dni).toBeUndefined();
    expect(r.values.name).toBeUndefined();
  });

  test('27. after the timeout, the local result', async () => {
    vi.useFakeTimers();
    const askApi = () => new Promise(() => {});
    const pending = extractDatos('Juan Pérez 12345678Z', fields, { askApi, today: TODAY, timeoutMs: 6000 });
    await vi.advanceTimersByTimeAsync(6001);
    const r = await pending;
    vi.useRealTimers();
    expect(r.values).toEqual({ name: 'Juan Pérez', dni: '12345678Z' });
    expect(r.unknown).toEqual(['job', 'plate']);
  });

  test('28. an API that fails or aborts leaves the local result', async () => {
    const r1 = await extractDatos('Juan Pérez 12345678Z', fields, { askApi: async () => { throw new Error('down'); }, today: TODAY });
    expect(r1.values).toEqual({ name: 'Juan Pérez', dni: '12345678Z' });
    const controller = new AbortController();
    const askApi = vi.fn(() => new Promise(() => {}));
    const pending = extractDatos('Juan Pérez 12345678Z', fields, { askApi, signal: controller.signal, today: TODAY });
    controller.abort();
    expect((await pending).values).toEqual({ name: 'Juan Pérez', dni: '12345678Z' });
  });

  test('29. a long paste goes in windows of 600 characters', async () => {
    const askApi = vi.fn(async () => ({ ok: true, values: {} }));
    await extractDatos(`${'Lorem ipsum dolor sit amet. '.repeat(40)}\nJuan Pérez`, fields, { askApi, today: TODAY });
    expect(askApi.mock.calls.length).toBeGreaterThan(1);
    expect(askApi.mock.calls.every(([text]) => text.length <= 600)).toBe(true);
  });

  test('30. nothing to ask: no call', async () => {
    const askApi = vi.fn();
    await extractDatos('12345678Z', [{ id: 'dni', label: 'DNI' }], { askApi, today: TODAY });
    expect(askApi).not.toHaveBeenCalled();
  });
});
