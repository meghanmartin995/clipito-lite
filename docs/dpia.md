# Evaluación de impacto (DPIA) mínima

RGPD, art. 35. Clipito Lite trata documentos con datos personales (DNI/NIE, domicilio, IBAN) y usa un modelo de IA de un proveedor de EE. UU., dos criterios de la lista de la AEPD. Por eso se hace esta evaluación, aunque el volumen sea de proyecto de clase.

## Tratamientos

| Tratamiento | Datos | Dónde | Base legal | Plazo |
|---|---|---|---|---|
| Tus datos | Los seis datos | Solo en el navegador (localStorage) | No hay tratamiento en servidor | Hasta que la persona pulsa *Olvidar*, que los borra del navegador junto con el certificado guardado, y llama a `DELETE /api/me` |
| Firma, iniciales y sello | La firma escrita o dibujada, las iniciales y el sello (nombre, CIF y ciudad) | Solo en este navegador (localStorage) | No hay tratamiento en servidor | Hasta que la persona pulsa *Olvidar* en *Tus datos*, que los borra del navegador |
| Certificado digital | El fichero `.p12`/`.pfx` con la clave privada, su nombre, el titular, el emisor y la caducidad. La contraseña no se guarda | Solo en este navegador (IndexedDB), tras la primera firma con certificado | No hay tratamiento en servidor | Hasta que la persona pulsa *Olvidar* en *Tus datos* o elige otro certificado, que lo sustituye |
| Archivos | Documentos, lo rellenado o añadido en ellos, la etapa y la firma, y el PDF firmado con certificado | Solo en el navegador (IndexedDB) | No hay tratamiento en servidor | Hasta que la persona los quita desde *Archivos* o pulsa *Olvidar*, que los borra del navegador |
| Caja de peticiones | La petición y el texto del documento, de todas sus páginas, enmascarados | Anthropic (EE. UU.) | Contrato, art. 6.1.b: es el servicio que la persona pide | Lo que diga la política de Anthropic para la API; no se usa para entrenar |
| Trazas de la caja | Lo mismo, enmascarado, más tokens, coste y latencia, sin el id anónimo del navegador, y la puntuación 0 o 1 (👎 o 👍) si la persona la da; la puntuación solo lleva el id de la traza y el valor | Langfuse Cloud (UE) | Interés legítimo, art. 6.1.f: medir calidad y coste | 30 días. *Olvidar* no las borra: nada las une al navegador |
| Recuento diario | Peticiones a la caja, envíos a firmar creados, conversiones y sellos de tiempo de cada id anónimo y de cada dirección IP | Solo en memoria de la API (Render, Fráncfort), sin disco ni trazas | Interés legítimo, art. 6.1.f: repartir el presupuesto de la caja, no agotar el conversor ni la autoridad de sellado gratis y frenar abusos (ponderación abajo) | Hasta la primera petición del día siguiente (UTC) o hasta que la API se reinicia |
| Errores | Pila del error, navegador | Sentry (UE) | Interés legítimo, art. 6.1.f | 30 días |
| Visitas a la web | IP y navegador de cada visita | Netlify, encargado del alojamiento de la web; contrato y ubicación `[pendiente]` | Interés legítimo, art. 6.1.f: servir la web y protegerla de abusos y ataques (considerando 49) | Plazo de los registros `[pendiente]` |
| Fuentes de la web | IP y datos técnicos de la petición de quien abre la landing o la app | Google (Google Ireland Ltd. y Google LLC), tercero que sirve Google Fonts, de donde la landing y la app cargan sus fuentes; no es un encargado ni trata documentos ni datos de la app | Interés legítimo, art. 6.1.f: mostrar la interfaz con su tipografía | El que fija Google en su política para los registros de Google Fonts; Clipito no recibe ni guarda esos datos |
| Clave propia de Anthropic | La clave que la persona guarda en la caja de peticiones | Solo en este navegador (localStorage, `clipito.own-key`); viaja en `X-Api-Key` con cada petición a la API, que la usa para esa petición y no la guarda | No se guarda en servidor | Hasta que la persona la quita en su panel o pulsa *Olvidar* |
| Datos de idioma del OCR | Los datos de idioma de Tesseract (español e inglés), sin datos personales | Solo en el navegador (IndexedDB, `keyval-store`) | No hay datos personales | Hasta que la persona borra el almacenamiento del navegador; *Olvidar* no los borra |
| Envíos a firmar | El PDF enviado y el firmado, el nombre de quien firma, el de quien envía (si está en *Tus datos*), el sitio de la firma, los huecos que rellena quien firma y el motivo si lo rechaza; además, el estado, las fechas y las huellas SHA-256 de los documentos, de los tokens y del id anónimo | Postgres de Render (Fráncfort). Todo cifrado con Fernet salvo el estado, las fechas y las huellas | Contrato, art. 6.1.b | 7 días después de firmar o rechazar; 30 días después del envío si nadie responde. *Olvidar* los borra antes |
| Firma por móvil (pestaña *Móvil*) | La imagen de la firma dibujada en el móvil, con las huellas del token y del id anónimo | Postgres de Render (Fráncfort), cifrada con Fernet | Contrato, art. 6.1.b | Se borra cuando el ordenador la recoge, o a los 15 minutos |
| Envíos en el navegador | Por archivo enviado: los tokens del enlace, el nombre de quien firma, la fecha, el estado, el motivo y el registro de firma | Solo en el navegador que envió (localStorage, `clipito.sends`) | No hay tratamiento en servidor | Hasta que la persona pulsa *Olvidar* o quita el archivo de *Archivos* |
| Pantalla de quien firma (`/firmar/`) | El documento que abre quien firma y lo que escribe en él | En memoria de su navegador. Al abrir el PDF, `pdf/` guarda el original en IndexedDB y la pantalla lo borra en cuanto lo tiene en memoria. Queda la petición de almacenamiento persistente que hace `pdf/` al abrir un PDF; Firefox la pregunta y guarda la respuesta como permiso del sitio | No hay tratamiento en servidor | Mientras la pestaña está abierta |
| Conversión a PDF | El documento que no es PDF ni foto, hasta 20 MB | Pasa por la API (Render, Fráncfort), que lo tiene solo en memoria, y por Gotenberg (Render, Fráncfort), que lo tiene en su contenedor solo mientras convierte. Gotenberg recibe un nombre fijo, no el original. No se guarda ni se registra | Contrato, art. 6.1.b: es el servicio que la persona pide al abrir el documento | Se borra al devolver el PDF |

## Ponderación del recuento diario

- **Interés:** que la caja no gaste más de 10 $, que el conversor gratis no se agote y que nadie acapare ni abuse de la caja, del conversor ni de los envíos a firmar (art. 6.1.f, considerando 49).
- **Necesidad:** sin cuentas, el id anónimo y la IP son lo único que permite aplicar el límite por persona.
- **Equilibrio:** solo se guardan contadores, en memoria, sin escribirlos en disco ni en las trazas ni cruzarlos con otros datos, y se borran cada día (art. 5.1.c y 5.1.e).
- **Oposición:** la persona puede oponerse por el correo de contacto, `[pendiente]` (art. 21).

## Encargados

Anthropic (EE. UU., cláusulas contractuales tipo de su DPA), Render (Fráncfort; aloja la API, el conversor Gotenberg y la Postgres de los envíos), Langfuse Cloud (UE), Sentry (UE) y Netlify (alojamiento de la web). Queda `[pendiente]`: el contrato y los registros de Render; el contrato de Langfuse y el de Sentry; y de Netlify, el contrato, la ubicación, el plazo de los registros y la garantía de transferencia (marco de privacidad de datos, Decisión 2023/1795, o cláusulas contractuales tipo, Decisión 2021/914). Google (Google Ireland Ltd. y Google LLC) no es un encargado: es un tercero que sirve las fuentes de la landing y de la app y recibe la IP y los datos técnicos de cada petición. La transferencia a Google LLC (EE. UU.) se apoya en su adhesión al Marco de Privacidad de Datos UE-EE. UU., decisión de adecuación de la Comisión (art. 45).

## Riesgos y medidas

| Riesgo | Probabilidad | Impacto | Medida |
|---|---|---|---|
| Un DNI o IBAN llega a Anthropic o a Langfuse | Media | Alto | Los datos guardados se cambian por marcadores en el navegador, y Presidio enmascara DNI, NIE, IBAN, correo y teléfono en la API antes de llamar a Haiku |
| Transferencia a EE. UU. | Segura | Medio | Cláusulas contractuales tipo del DPA de Anthropic; solo viaja texto enmascarado |
| Google recibe la IP de quien abre la landing o la app al cargar las fuentes | Segura | Bajo | Google LLC está adherida al Marco de Privacidad de Datos UE-EE. UU. (art. 45); solo viajan la IP y los datos técnicos de la petición. Riesgo residual: servir las fuentes desde el propio origen lo elimina |
| Un PDF esconde instrucciones para sacar datos | Baja | Alto | El texto del PDF va como datos, el filtro local revisa la petición y la IA solo puede llamar a acciones de la app |
| La persona no sabe que responde una IA | Baja | Medio | Etiqueta "IA" en cada respuesta (art. 50 del AI Act) |
| No se pueden borrar los datos sin cuenta | Media | Medio | Un id anónimo por navegador; *Olvidar* borra los archivos y los envíos guardados en el navegador y llama a `DELETE /api/me`, que borra del servidor los envíos y las firmas por móvil creados con ese id. Las trazas no llevan ese id: no se asocian a nadie y se borran a los 30 días |
| Alguien con el enlace lee el documento enviado | Baja | Alto | Token de 32 bytes aleatorios en el fragmento del enlace (tras `#`), que no llega al servidor de la web; la API lo recibe en la cabecera `X-Sign-Token` y guarda solo su huella SHA-256; no hay listados; un token erróneo o vencido responde igual que uno que no existe. Sentry no recibe el token |
| Se filtra la base de los envíos | Baja | Alto | Documentos, nombres, huecos y motivos cifrados con Fernet; la clave sale de `SIGN_STORE_KEY`, que genera Render y no se escribe en ninguna parte; nada se guarda más de 30 días |
| El documento que se sube para convertir se queda en el servidor o se lee por el camino | Baja | Alto | Solo se suben documentos que no son PDF ni fotos, de hasta 20 MB y 20 al día por persona y por IP. Viajan por HTTPS a la API y de la API a Gotenberg, que pide autenticación básica. La API los lee en memoria, sin escribirlos en disco ni en logs, y responde con `Cache-Control: no-store`; Gotenberg no recibe el nombre original |
| Decisiones automatizadas (art. 22) | No aplica | — | La IA no decide nada sobre la persona: propone pasos que se ven; cada paso se deshace por separado y *Deshacer todo* quita la petición entera |

## Derechos

- **Acceso y borrado:** *Tus datos* muestra lo guardado en el navegador; *Olvidar* lo borra allí, archivos incluidos, y llama a `DELETE /api/me`. *Olvidar* no borra las trazas, porque no llevan el id del navegador; Langfuse las borra a los 30 días.
- **Oposición:** al recuento diario, por el correo de contacto (art. 21).
- **Información:** `/privacidad` y `/cookies` se lo cuentan a la persona; el README y *Dónde se guarda cada cosa* del PRD dicen qué sale del navegador y por qué.

## Conclusión

Con las medidas de arriba, el riesgo residual es bajo. No hace falta consulta previa a la AEPD (art. 36). Se revisa si se añaden cuentas, pagos o un proveedor nuevo.
