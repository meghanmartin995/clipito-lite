/* Makes the fixture PDFs of e2e/tests/chat-flow-docs.spec.js: six everyday Spanish documents with underscored blanks
   («Nombre: ________»), as real ones print them. All names, IDs and companies are made up.
   Run from e2e/: node fixtures/docs/make.mjs */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';

const HERE = dirname(fileURLToPath(import.meta.url));
const A4 = [595.28, 841.89];
const LEFT = 64;
const WIDTH = A4[0] - 2 * LEFT;
const BLANK = '_'.repeat(30);

/* A small writer: lines from the top of an A4 page, wrapping paragraphs, a new page when one is full. */
async function writer(title) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setAuthor('Clipito e2e');
  pdf.setCreator('e2e/fixtures/docs/make.mjs');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page;
  let y;
  const newPage = () => { page = pdf.addPage(A4); y = A4[1] - 72; };
  newPage();
  const room = need => { if (y - need < 72) newPage(); };
  const line = (text, { size = 10.5, f = font, gap = 6, x = LEFT } = {}) => {
    room(size + gap);
    page.drawText(text, { x, y: y - size, size, font: f, color: rgb(0.1, 0.1, 0.1) });
    y -= size + gap;
  };
  const w = {
    title: text => { line(text, { size: 15, f: bold, gap: 4 }); },
    sub: text => { line(text, { size: 9.5, gap: 16 }); },
    heading: text => { y -= 6; line(text, { size: 11, f: bold, gap: 8 }); },
    para(text, opts = {}) {
      const size = opts.size ?? 10.5;
      let row = '';
      for (const word of text.split(' ')) {
        const next = row ? `${row} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) > WIDTH) { line(row, { size, gap: 4 }); row = word; } else row = next;
      }
      if (row) line(row, { size, gap: 4 });
      y -= 6;
    },
    /* «Nombre: ______» on its own line. */
    blank: (label, length = 30) => line(`${label}: ${'_'.repeat(length)}`, { gap: 10 }),
    /* Two blanks on one line: «Fecha: ____   Firma: ____». */
    pair: (a, b) => line(`${a}: ${'_'.repeat(18)}      ${b}: ${'_'.repeat(18)}`, { gap: 10 }),
    raw: (text, opts) => line(text, opts),
    space: (n = 10) => { y -= n; },
    /* Two signature columns. */
    signatures(a, b) {
      room(80);
      y -= 24;
      page.drawText(a, { x: LEFT, y: y - 10.5, size: 10.5, font });
      if (b) page.drawText(b, { x: LEFT + WIDTH / 2 + 20, y: y - 10.5, size: 10.5, font });
      y -= 48;
      page.drawText('_'.repeat(26), { x: LEFT, y, size: 10.5, font });
      if (b) page.drawText('_'.repeat(26), { x: LEFT + WIDTH / 2 + 20, y, size: 10.5, font });
      y -= 20;
    },
    date: city => line(`En ${city}, a ____ de ______________ de 2026.`, { gap: 10 }),
    async save(name) {
      const pages = pdf.getPages();
      pages.forEach((p, i) => p.drawText(`Página ${i + 1} de ${pages.length}`, { x: A4[0] / 2 - 28, y: 40, size: 8.5, font, color: rgb(0.45, 0.45, 0.45) }));
      writeFileSync(join(HERE, name), await pdf.save({ useObjectStreams: false }));
      console.log(name);
    },
  };
  return w;
}

/* a) Solicitud general a un ayuntamiento: one party (the solicitante), an optional representante. */
async function instancia() {
  const w = await writer('Solicitud general');
  w.title('AYUNTAMIENTO DE VILLAFICTICIA DEL RÍO');
  w.sub('Registro General · Plaza Mayor 1, 50000 Villaficticia del Río');
  w.title('SOLICITUD GENERAL (INSTANCIA)');
  w.heading('Datos del solicitante');
  w.blank('Nombre y apellidos');
  w.blank('DNI/NIE');
  w.blank('Domicilio');
  w.blank('Código postal y municipio', 22);
  w.blank('Teléfono');
  w.blank('Correo electrónico', 24);
  w.heading('Datos del representante (solo si actúa en nombre de otra persona)');
  w.blank('Nombre del representante', 22);
  w.blank('DNI/NIE del representante', 20);
  w.heading('EXPONE');
  w.raw('_'.repeat(78));
  w.raw('_'.repeat(78));
  w.heading('SOLICITA');
  w.raw('_'.repeat(78));
  w.raw('_'.repeat(78));
  w.para('Los datos se tratarán por el Ayuntamiento para tramitar esta solicitud, conforme al Reglamento (UE) 2016/679.', { size: 8.5 });
  w.date('Villaficticia del Río');
  w.signatures('Firma del solicitante');
  await w.save('instancia-ayuntamiento.pdf');
}

/* b) Autorización para recoger documentación: autorizante and autorizado. */
async function autorizacion() {
  const w = await writer('Autorización para recoger documentación');
  w.title('AUTORIZACIÓN PARA RECOGER DOCUMENTACIÓN');
  w.sub('Centro de Salud Ficticio Norte · Servicio de Admisión');
  w.heading('Persona que autoriza');
  w.blank('Nombre y apellidos');
  w.blank('DNI/NIE');
  w.blank('Domicilio');
  w.blank('Teléfono');
  w.heading('Persona autorizada');
  w.blank('Nombre y apellidos');
  w.blank('DNI/NIE');
  w.blank('Relación con quien autoriza', 18);
  w.para('Autorizo a la persona indicada a recoger en mi nombre la siguiente documentación, y a firmar el recibí correspondiente:');
  w.blank('Documentación', 40);
  w.para('La persona autorizada deberá presentar su DNI/NIE original y una copia del de quien autoriza.', { size: 9 });
  w.date('Zaragoza');
  w.signatures('Firma de quien autoriza', 'Firma de la persona autorizada');
  await w.save('autorizacion-recoger.pdf');
}

/* c) Contrato de compraventa de vehículo: vendedor and comprador, matrícula, precio, fecha. */
async function compraventa() {
  const w = await writer('Contrato de compraventa de vehículo');
  w.title('CONTRATO DE COMPRAVENTA DE VEHÍCULO');
  w.sub('Entre particulares');
  w.date('Sevilla');
  w.heading('REUNIDOS');
  w.raw('De una parte, EL VENDEDOR:', { gap: 8 });
  w.blank('Nombre');
  w.blank('DNI/NIE');
  w.blank('Domicilio');
  w.raw('De otra parte, EL COMPRADOR:', { gap: 8 });
  w.blank('Nombre');
  w.blank('DNI/NIE');
  w.blank('Domicilio');
  w.heading('DATOS DEL VEHÍCULO');
  w.blank('Marca y modelo', 24);
  w.blank('Matrícula', 20);
  w.blank('Número de bastidor', 24);
  w.blank('Kilómetros', 16);
  w.heading('CLÁUSULAS');
  w.para('PRIMERA. El vendedor vende al comprador el vehículo descrito, libre de cargas y al corriente del Impuesto de Vehículos de Tracción Mecánica.');
  w.blank('SEGUNDA. Precio de la venta (en euros)', 16);
  w.para('TERCERA. El comprador declara conocer el estado del vehículo y lo acepta. El vendedor entrega en este acto la documentación y las llaves.');
  w.para('CUARTA. El comprador se compromete a solicitar el cambio de titularidad ante la DGT en el plazo de 30 días.');
  w.signatures('Fdo. El vendedor', 'Fdo. El comprador');
  await w.save('compraventa-vehiculo.pdf');
}

/* d) Hoja de inscripción / formulario de alta: one person, correo, teléfono, IBAN, Sí/No boxes. */
async function inscripcion() {
  const w = await writer('Hoja de inscripción');
  w.title('HOJA DE INSCRIPCIÓN · CLUB DEPORTIVO EJEMPLO');
  w.sub('Temporada 2026-2027 · Alta de socio');
  w.heading('Datos personales');
  w.blank('Nombre y apellidos');
  w.blank('Fecha de nacimiento', 20);
  w.blank('DNI/NIE');
  w.blank('Domicilio');
  w.blank('Correo electrónico', 24);
  w.blank('Teléfono móvil', 26);
  w.heading('Domiciliación de la cuota (25 € al mes)');
  w.blank('Titular de la cuenta', 24);
  w.blank('IBAN', 34);
  w.heading('Preferencias');
  w.raw('¿Desea recibir el boletín por correo?           [  ] Sí     [  ] No', { gap: 10 });
  w.raw('¿Autoriza el uso de su imagen en la web?        [  ] Sí     [  ] No', { gap: 10 });
  w.raw('¿Tiene alguna lesión o alergia?                 [  ] Sí     [  ] No', { gap: 10 });
  w.para('Al firmar acepto el reglamento interno del club y la domiciliación de las cuotas en la cuenta indicada.', { size: 9 });
  w.blank('Fecha', 18);
  w.signatures('Firma del socio');
  await w.save('inscripcion-alta.pdf');
}

/* e) Factura proforma: emisor and cliente, concepto, importe, IVA. */
async function proforma() {
  const w = await writer('Factura proforma');
  w.title('FACTURA PROFORMA');
  w.blank('Número', 14);
  w.blank('Fecha', 18);
  w.heading('Emisor');
  w.blank('Razón social o nombre', 24);
  w.blank('NIF/CIF', 24);
  w.blank('Domicilio');
  w.heading('Cliente');
  w.blank('Razón social o nombre', 24);
  w.blank('NIF/CIF', 24);
  w.blank('Domicilio');
  w.heading('Detalle');
  w.blank('Concepto', 44);
  w.blank('Importe (sin IVA)', 16);
  w.blank('IVA (21 %)', 16);
  w.blank('Total', 16);
  w.heading('Forma de pago');
  w.blank('Transferencia a IBAN', 34);
  w.para('Documento sin validez fiscal. La factura definitiva se emitirá al recibir el pago.', { size: 9 });
  await w.save('factura-proforma.pdf');
}

/* f) Contrato de trabajo simple: empresa and trabajador, puesto, salario. */
async function trabajo() {
  const w = await writer('Contrato de trabajo');
  w.title('CONTRATO DE TRABAJO');
  w.sub('Modelo simplificado');
  w.date('Madrid');
  w.heading('REUNIDOS');
  w.raw('De una parte, LA EMPRESA:', { gap: 8 });
  w.blank('Razón social', 26);
  w.blank('CIF', 30);
  w.blank('Representada por', 26);
  w.raw('De otra parte, EL TRABAJADOR O TRABAJADORA:', { gap: 8 });
  w.blank('Nombre');
  w.blank('DNI/NIE');
  w.blank('Número de afiliación a la Seguridad Social', 16);
  w.blank('Domicilio');
  w.heading('CLÁUSULAS');
  w.blank('PRIMERA. Puesto de trabajo', 22);
  w.blank('SEGUNDA. Fecha de inicio', 22);
  w.blank('TERCERA. Salario bruto anual (en euros)', 14);
  w.para('CUARTA. La jornada será de 40 horas semanales, de lunes a viernes. El periodo de prueba será de dos meses.');
  w.para('QUINTA. En lo no previsto, se aplica el Estatuto de los Trabajadores y el convenio colectivo del sector.');
  w.signatures('Fdo. La empresa', 'Fdo. El trabajador o trabajadora');
  await w.save('contrato-trabajo.pdf');
}

for (const make of [instancia, autorizacion, compraventa, inscripcion, proforma, trabajo]) await make();
