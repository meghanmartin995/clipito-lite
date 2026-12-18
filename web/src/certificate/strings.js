/* Texts of the certificate module: Spanish here, English in CERT_EN (Spanish text -> English text), merged into the prototype dictionary. */
export const TITLE = 'Firmar con certificado';
export const PICK = 'Elige tu certificado';
export const PICK_HINT = 'Archivo .p12 o .pfx';
export const STORED = 'Guardado en este navegador';
export const WILL_STORE = 'Se guardará en este navegador';
export const CHANGE = 'Cambiar';
export const ADD_SHORT = 'Añadir otro';
export const ADD_ANOTHER = 'Añadir otro certificado';
export const CERTIFICATES = 'Certificados';
export const REMOVE = 'Quitar';
export const REMOVED = 'Certificado quitado';
export const UNDO = 'Deshacer';
export const EXPIRES = 'Caduca el'; // «Caduca el 06/05/2027»: English by the pattern of the prototype
export const WHERE = '¿Dónde está mi certificado?';
export const ON_MAC = 'En el Mac';
export const ON_WINDOWS = 'En Windows';
export const PASSWORD = 'Contraseña del certificado';
export const SIGN = 'Firmar';
export const REMEMBER_TOUCH = 'Recordar con Touch ID';
export const SIGN_TOUCH = 'Firmar con Touch ID';
export const TOUCH_NOT_KEPT = 'Touch ID no está disponible en este navegador';
export const USE_PASSWORD = 'Usar contraseña';
export const CANCEL = 'Cancelar';
export const NEED_P12 = 'Usa un archivo .p12 o .pfx';
export const SIGNED = 'Firmado con certificado';
export const SIGNED_NOT_SAVED = 'Firmado, pero el certificado no se ha guardado en este navegador';
export const SIGNED_NO_TIMESTAMP = 'Firmado, pero sin sello de tiempo';
export const SIGNED_NOT_SAVED_NO_TIMESTAMP = 'Firmado sin sello de tiempo, y el certificado no se ha guardado en este navegador';
export const INVALID = 'La firma digital ya no es válida';
export const RESIGN = 'Hay que volver a firmar con el certificado: la descarga no lleva ni la firma ni el sello';
export const GENERIC = 'Algo ha fallado. Inténtalo de nuevo.';

/* The message of each error code of errors.js that the panel shows. */
export const ERROR_TEXT = {
  wrong_password: 'La contraseña no es correcta',
  no_private_key: 'El archivo no trae la clave privada. Expórtalo con ella',
  expired: 'El certificado ha caducado',
  not_certificate: 'Elige un archivo .p12 o .pfx válido',
  unsupported_key: 'Este tipo de certificado no se puede usar',
  revoked: 'Este certificado está revocado. Pide uno nuevo.',
};

export const CERT_EN = {
  [TITLE]: 'Sign with a certificate',
  [PICK]: 'Choose your certificate',
  [PICK_HINT]: '.p12 or .pfx file',
  [STORED]: 'Saved in this browser',
  [WILL_STORE]: 'It will be saved in this browser',
  [CHANGE]: 'Change',
  [ADD_SHORT]: 'Add another',
  [ADD_ANOTHER]: 'Add another certificate',
  [CERTIFICATES]: 'Certificates',
  [REMOVE]: 'Remove',
  [REMOVED]: 'Certificate removed',
  [UNDO]: 'Undo',
  [WHERE]: 'Where is my certificate?',
  [ON_MAC]: 'On a Mac',
  [ON_WINDOWS]: 'On Windows',
  [PASSWORD]: 'Certificate password',
  [REMEMBER_TOUCH]: 'Remember with Touch ID',
  [SIGN_TOUCH]: 'Sign with Touch ID',
  [TOUCH_NOT_KEPT]: 'Touch ID is not available in this browser',
  [USE_PASSWORD]: 'Use password',
  [NEED_P12]: 'Use a .p12 or .pfx file',
  [SIGNED]: 'Signed with a certificate',
  [SIGNED_NOT_SAVED]: 'Signed, but the certificate was not saved in this browser',
  [SIGNED_NO_TIMESTAMP]: 'Signed, but without a timestamp',
  [SIGNED_NOT_SAVED_NO_TIMESTAMP]: 'Signed without a timestamp, and the certificate was not saved in this browser',
  [INVALID]: 'The digital signature is no longer valid',
  [RESIGN]: 'Sign again with the certificate: the download has neither the signature nor the stamp',
  [ERROR_TEXT.wrong_password]: 'The password is not correct',
  [ERROR_TEXT.no_private_key]: 'The file has no private key. Export it with the key',
  [ERROR_TEXT.expired]: 'The certificate has expired',
  [ERROR_TEXT.not_certificate]: 'Choose a valid .p12 or .pfx file',
  [ERROR_TEXT.unsupported_key]: 'This type of certificate cannot be used',
  [ERROR_TEXT.revoked]: 'This certificate has been revoked. Ask for a new one.',
  'No se pudo comprobar si el certificado está revocado': 'Could not check whether the certificate is revoked',
  'Abre Acceso a Llaveros.': 'Open Keychain Access.',
  'Elige Mis certificados y selecciona el tuyo.': 'Choose My Certificates and select yours.',
  'Archivo → Exportar ítems y guarda como Intercambio de información personal (.p12).': 'File → Export Items and save as Personal Information Exchange (.p12).',
  'Escribe una contraseña para el fichero.': 'Type a password for the file.',
  'Pulsa Windows + R, escribe certmgr.msc y acepta; o abre Opciones de Internet → Contenido → Certificados.': 'Press Windows + R, type certmgr.msc and accept; or open Internet Options → Content → Certificates.',
  'En Personal → Certificados, selecciona el tuyo.': 'In Personal → Certificates, select yours.',
  'Acciones → Todas las tareas → Exportar. Elige «Exportar la clave privada» y el formato .pfx.': 'Actions → All Tasks → Export. Choose "Export the private key" and the .pfx format.',
};
