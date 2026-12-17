/* Rules of the certificate module. Application: pure, no DOM, no network; imports only the error catalog. */
import { expired } from './errors.js';

const pad = n => String(n).padStart(2, '0');

/* Local date and time as 2026-12-14 10:32, the same in Spanish and English. */
export const formatStampDate = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;

/* Throws expired (with the date) when the certificate stopped being valid before now. */
export function checkValidity({ notAfter }, now) {
  if (now.getTime() > new Date(notAfter).getTime()) throw expired(new Date(notAfter));
}

/* The day as AutoFirma writes it: dd/MM/yyyy. */
export const formatAutoFirmaDay = date => `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;

/* The text of the visible stamp, as AutoFirma's default visible signature writes it (one line; the stamp wraps it).
   AutoFirma (Cliente @firma) default template, pdfLayer2Text in afirma-ui-simple-configurator-common/src/main/resources/properties/preferences.properties
   and SignPdfUiPreview.25 in afirma-simple/src/main/resources/properties/signpdfuimessages/signpdfuimessages_es_ES.properties:
   "Firmado por $$SUBJECTCN$$ el día $$SIGNDATE=dd/MM/yyyy$$ con un certificado emitido por $$ISSUERCN$$"
   (https://github.com/ctt-gob-es/clienteafirma, commit 7699f3b). holder and issuer are the CN of the subject and of the issuer of the certificate. */
export const stampLines = (holder, issuer, signedAt) => [`Firmado por ${holder} el día ${formatAutoFirmaDay(signedAt)} con un certificado emitido por ${issuer}`];

/* The line Tus datos shows for the saved certificate, with the day as dd/mm/yyyy. */
export const certificateSummary = ({ holder, issuer, notAfter }) => `${holder} (${issuer}), caduca ${formatAutoFirmaDay(new Date(notAfter))}`;

/* The issuer in a few letters for the list of certificates: FNMT for any of the Fábrica's authorities, else its name without «AC». */
export const issuerShort = issuer => {
  const name = String(issuer ?? '').trim();
  if (/FNMT/i.test(name)) return 'FNMT';
  const plain = name.replace(/^AC\s+/i, '');
  return plain.length > 24 ? `${plain.slice(0, 23)}…` : plain;
};

const STEPS = {
  mac: [
    'Abre Acceso a Llaveros.',
    'Elige Mis certificados y selecciona el tuyo.',
    'Archivo → Exportar ítems y guarda como Intercambio de información personal (.p12).',
    'Escribe una contraseña para el fichero.',
  ],
  windows: [
    'Pulsa Windows + R, escribe certmgr.msc y acepta; o abre Opciones de Internet → Contenido → Certificados.',
    'En Personal → Certificados, selecciona el tuyo.',
    'Acciones → Todas las tareas → Exportar. Elige «Exportar la clave privada» y el formato .pfx.',
    'Escribe una contraseña para el fichero.',
  ],
};

/* platform: 'mac' or 'windows'. Any other value has no steps. */
export const exportSteps = platform => [...(STEPS[platform] ?? [])];

export const isCertificateName = name => /\.(p12|pfx)$/i.test(String(name ?? ''));

/* True while the document still draws what was signed. */
export const stillSigned = (signedKey, docKey) => signedKey != null && signedKey === docKey;
