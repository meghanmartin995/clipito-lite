# Validación de la firma digital

La firma con certificado de Clipito Lite es PAdES-B-T: una firma CAdES separada (`ETSI.CAdES.detached`) con resumen SHA-256, el atributo `signing-certificate-v2` y un sello de tiempo RFC 3161 de DigiCert. Este documento dice qué se comprueba en cada CI y cómo se valida a mano en Adobe Acrobat y en VALIDe con un certificado real.

## Lo que se comprueba en cada CI

[`api/timestamp/tests/test_pades_timestamp.py`](../api/timestamp/tests/test_pades_timestamp.py) valida con pyHanko, sin red, un PDF firmado por `web/src/certificate/pdf-signer.js`, el mismo código que firma en el navegador. El PDF está en `api/timestamp/tests/fixtures/signed-timestamped.pdf`, firmado con un certificado de prueba (cadena de tres: raíz, intermedia y «Ada Prueba») y sellado por una autoridad de sellado de prueba. Lo genera `node scripts/timestamp-fixture.mjs` desde `web/`; las claves privadas no salen del script.

El test comprueba:

- **Integridad:** la firma está intacta y cubre el archivo entero; un byte cambiado dentro de lo que cubre la deja de dar por intacta.
- **Confianza:** la cadena llega a la raíz de prueba (`signer-root.pem`).
- **Sello de tiempo:** está, está intacto y llega a la raíz de la autoridad de prueba (`tsa-root.pem`).
- **Datos del certificado:** filtro `Adobe.PPKLite`, subfiltro `ETSI.CAdES.detached`, resumen SHA-256, el atributo `signing-certificate-v2`, el firmante «Ada Prueba» (ES) y su cadena dentro de la firma.

Antes de firmar, la web manda a `POST /api/cert-status` solo los certificados públicos (el del firmante y el de su emisor), nunca la clave, y la API pregunta al OCSP del emisor (o a su CRL si el certificado no trae OCSP) si está revocado. Si está revocado, no firma y dice «Este certificado está revocado (sustituido el 05/06/2026). Pide uno nuevo a la FNMT.»; si ha caducado, da el aviso de caducado. Si el OCSP no responde, firma y el aviso de firmado añade «No se pudo comprobar si el certificado está revocado».

Lo que no puede comprobar: que Adobe Acrobat y VALIDe aceptan la firma de un certificado de la FNMT real con el sello real de DigiCert. Un certificado real no puede ir en el repositorio, así que eso es una comprobación a mano.

## Validación a mano

Hace falta un certificado de persona física de la FNMT en `.p12` o `.pfx`, vigente y sin revocar, con su contraseña. Una firma hecha con un certificado revocado queda intacta y con su sello de tiempo, pero no es válida: la firma de prueba del 16/12/2026 usó un certificado revocado el 05/06/2026, así que no sirve como firma válida. El PDF firmado tiene los datos del certificado: no lo subas al repositorio.

### 1. Firmar un PDF de prueba

1. Abre https://lite.clipito.app/app/ y suelta un PDF sin datos personales, por ejemplo `docs/samples/formulario-domiciliacion.pdf`.
2. En **+**, elige *Firma digital* (o la pestaña *Certificado* de la ventana de firma), elige el `.p12` o `.pfx`, escribe la contraseña y coloca la firma.
3. Comprueba que no sale «Firmado, pero sin sello de tiempo». Si sale, `/api/timestamp` no respondió: repite más tarde.
4. Descarga el PDF.

### 2. Adobe Acrobat Reader

1. Abre el PDF descargado en Adobe Acrobat Reader (gratis) y abre el panel de firmas.
2. Si Acrobat dice que no puede comprobar la identidad del firmante, activa en *Preferencias > Administrador de confianza* la confianza en los certificados de la Lista de confianza de la UE (EUTL), actualízala y vuelve a abrir el PDF: la raíz de la FNMT está en esa lista.
3. Resultado esperado: la firma es válida, el documento no se ha modificado desde que se firmó, el firmante es el titular del certificado y la firma lleva un sello de tiempo incrustado de DigiCert.

### 3. VALIDe

1. Abre VALIDe (https://valide.redsara.es) y elige validar una firma.
2. Sube el PDF descargado.
3. Resultado esperado: la firma es válida, el formato es PAdES, el certificado es de la FNMT y vigente, y consta el sello de tiempo.

### 4. Anotarlo

Anota cada validación en la tabla de abajo, con la fecha, la versión de Acrobat y el resultado de cada uno; todavía no hay ninguna. Las capturas no llevan el nombre ni el DNI del titular.

| Fecha | Navegador | Acrobat | VALIDe | Resultado |
| --- | --- | --- | --- | --- |
