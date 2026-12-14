/* Rules of the certificate module. Application: pure, no DOM, no network; imports only the error catalog. */
import { expired } from './errors.js';

const pad = n => String(n).padStart(2, '0');

/* Local date and time as 2026-12-14 10:32, the same in Spanish and English. */
export const formatStampDate = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
const formatDay = date => formatStampDate(date).slice(0, 10);

/* Throws expired (with the date) when the certificate stopped being valid before now. */
export function checkValidity({ notAfter }, now) {
  if (now.getTime() > new Date(notAfter).getTime()) throw expired(new Date(notAfter));
}

/* The lines of the visible stamp: what it says, who holds the certificate and when it was signed. */
export const stampLines = (holder, signedAt) => ['Firmado digitalmente', holder, formatStampDate(signedAt)];

/* The line Tus datos shows for the saved certificate. */
export const certificateSummary = ({ holder, issuer, notAfter }) => `${holder} (${issuer}), caduca ${formatDay(new Date(notAfter))}`;

const STEPS = {
  mac: [
    'Abre Acceso a Llaveros.',
    'Elige Mis certificados y selecciona el tuyo.',
    'Archivo → Exportar objetos y guarda como Intercambio de información personal (.p12).',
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
