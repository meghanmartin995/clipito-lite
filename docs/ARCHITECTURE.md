# Mapa de capas

Estas rutas son la única referencia válida para ubicar archivos. La plantilla se adapta al proyecto, nunca al revés.

Este fichero recoge decisiones estables y transversales del proyecto. Se escribe al crearlo y después solo cambia la parte afectada cuando una tarea cambia una de estas decisiones. Los detalles de cada tarea (nombres de operaciones, ficheros que toca, pasos de implementación) van en el plan de su issue.

El proyecto tiene dos partes con capas, la API (`api/`) y la web (`web/`), y cuatro carpetas fuera de ellas, `shared/`, `loadtest/`, `evals/` y `scripts/`.

## Mapa de capas: API

| Rol | Ruta o glob | Notas |
| --- | --- | --- |
| Presentación | `api/<módulo>/router.py`, `api/health/router.py` | Un `APIRouter` por módulo; `api/health/` sirve `GET /healthz/details` y solo lee `api.counters` y las funciones de estado de `api/ask`; valida la forma con Pydantic y traduce los errores a HTTP. En `convert`, el router lee el multipart en memoria con `python_multipart`. En `timestamp`, el router lee el JSON por trozos con un tope de 1 KB |
| Aplicación | `api/<módulo>/application.py` | Casos de uso y puertos (`Protocol`); hoy en `api/ask/`, `api/feedback/`, `api/sign_requests/`, `api/convert/` y `api/timestamp/` |
| Dominio | `api/<módulo>/domain.py` | Reglas y errores de dominio; hoy en `api/ask/`, `api/sign_requests/`, `api/convert/` y `api/timestamp/` |
| Infraestructura | `api/<módulo>/infrastructure/` | Adaptadores de los puertos: Anthropic, Ollama, Langfuse, Gotenberg, la autoridad de sellado RFC 3161 (`api/timestamp/infrastructure/rfc3161_authority.py`, con httpx y asn1crypto), guardrails, contadores, métricas; en `sign_requests`, almacén en memoria y en Postgres (psycopg), almacén que responde 502 cuando falta la clave (`unavailable_store.py`), almacén que responde 503 cuando falta `DATABASE_URL` en producción (`not_configured_store.py`), sello de tiempo del documento firmado (`timestamp_seal.py`, que implementa el puerto `Timestamper` con `seal_digest` de `api/timestamp`), cifrado Fernet, límite de creaciones, reloj y tokens. Los contadores de cada módulo (`counter_usage.py`, y `counter_limit.py` en `sign_requests`) implementan su puerto sobre `api/counters/` |
| Shared | `api/counters/` | Contadores con periodo y clave, en Postgres (psycopg, claves con HMAC) o en memoria, con caída a memoria si la base falla. No importa ningún módulo, y el dominio y la aplicación de los módulos no lo importan; solo su infraestructura (contratos de `.importlinter`) |
| Platform | `api/metrics.py`, `api/sentry.py`, `api/proxy.py` | Métricas de Prometheus y Sentry de toda la API; `api/proxy.py` es la entrada de producción (`api.proxy:app`), que envuelve `api.main:app` y toma la IP del cliente de los saltos del proxy de Render y de Cloudflare |
| Raíz de composición | `api/main.py`, `api/<módulo>/wiring.py` | `api/main.py` crea la app e incluye el `router` de cada módulo, apunta el `warm_up` de los que lo exponen y, en producción, lo lanza en un hilo tras arrancar; `wiring.py` crea las dependencias concretas del módulo |
| Pruebas | `api/<módulo>/tests/`, `api/tests/` | pytest, junto al módulo que prueban |

## Mapa de capas: web

| Rol | Ruta o glob | Notas |
| --- | --- | --- |
| Presentación | `web/src/prototype/`, `web/src/styles.css`, `web/app/index.html`, `web/firmar/index.html`, `web/index.html`, `web/legal.html`, `web/privacidad.html`, `web/cookies.html`, `web/condiciones.html`, `web/landing/`, `web/src/<módulo>/*view.js` y su CSS, `web/src/sign/` (`index.js`, `render.js`, `toolbar.js`, `clipboard.js`), `web/src/motion/` (`index.js`, `motion.css`), `web/src/download/`, `web/src/certificate/strings.js` | La interfaz del prototipo y la vista de cada módulo: pinta y lee la entrada. `sign/index.js` registra las acciones de firmar y añadir y escucha la barra de texto y el portapapeles del documento. `motion/` anima elementos que ya existen (luz de apertura, rellenado, trazo de la firma, brillo) y no anima nada con reducir movimiento. `download/` pinta la ventana de descarga y el aviso «Descargado» con Abrir; prepara y guarda el archivo a través de lo que le pasa `app.js`. La landing (`web/index.html` y `web/landing/`) y las páginas legales (`legal.html`, `privacidad.html`, `cookies.html` y `condiciones.html`) son páginas estáticas con sus textos ES/EN que cargan `landing.css` y `landing.js`; `landing.js` importa `strings.js`, `demo.js` y, de `web/src/`, solo `api-wake.js`, que despierta la API al abrir la página |
| Aplicación | `web/src/actions.js`, `web/src/<módulo>/service.js`, `web/src/sign/` (`spots.js`, `items.js`, `group.js`), `web/src/ocr/service.js` | Registro de las acciones de `shared/tools.json`; servicios de la variante ligera (aplicación y reglas juntas), sin DOM ni red. En `sign`, los servicios son `spots.js` (elegir el sitio de firma, ajustar la firma a su línea y buscar el hueco de fecha) e `items.js` (formato, ancho de la firma guardada y paso a elementos dibujables), puros y sin imports. En `ocr`, `service.js` reconoce una foto, ajusta su página, lee la orientación EXIF, mide la nitidez, decide si está borrosa y agrupa las palabras leídas en líneas de la página; es puro y sin imports. En `certificate`, `service.js` (validez, líneas del sello, resumen para *Tus datos*, pasos para exportar el certificado) solo importa `errors.js`, donde está el catálogo de `CertificateError` |
| Dominio | Ninguna | Variante ligera: las reglas viven en los servicios |
| Infraestructura | `web/src/<módulo>/*-client.js`, `web/src/<módulo>/*-store.js`, `web/src/client-id.js`, `web/src/api-wake.js`, `web/src/files/store.js`, `web/src/sign/saved.js`, `web/src/pdf/` (`reader.js`, `repair.js`, `writer.js`, `images.js`, `spots.js`, `overlay.js`), `web/src/ocr/` (`photo.js`, `recognizer.js`), `web/src/certificate/` (`p12-reader.js`, `pdf-signer.js`, `timestamp-client.js`, `buffer-global.js`) | Red (`fetch`), almacenamiento del navegador (`localStorage`, IndexedDB), pdf.js y pdf-lib. `api-wake.js` guarda si la API ha respondido en la página y hace una sola llamada a `/healthz`; no importa nada, lo usan la landing, `ask`, `send` y `pdf`, y las vistas no lo importan. En `pdf`, `convert-client.js` es lo único que usa la red: manda el documento a `/api/convert` y devuelve los bytes del PDF; `reader.js` pide a pdf.js sus cmaps y fuentes estándar en `/pdfjs/` del propio origen, que `web/scripts/copy-ocr-assets.mjs` copia a `public/` junto a los del OCR, y da el texto y los campos en puntos desde la esquina de la caja visible de la página; `repair.js` repara al abrir el PDF que pdf.js no abre (pdf-lib lo lee objeto a objeto y lo vuelve a escribir), reescribe con pdf.js (`extractPages`) el que pdf-lib no puede escribir y mira con pdf-lib si tiene firma digital o XFA; `writer.js` marca las casillas, quita el XFA del PDF que escribe y borra antes de guardar los objetos que el PDF nuevo no alcanza, así que una página quitada no queda en el archivo. En `ocr`, `photo.js` decodifica la foto con el navegador, o con heic-to (cargado en diferido) la .heic que el navegador no puede, y la pasa a PDF con pdf-lib, y `recognizer.js` lee el texto con tesseract.js, con sus datos servidos desde `/ocr/` del propio origen. En `certificate`, `p12-reader.js` lee el `.p12`/`.pfx` con node-forge; `pdf-signer.js` añade el hueco de firma con pdf-lib y firma PAdES (`ETSI.CAdES.detached`, con `signing-certificate-v2`) con @signpdf, y añade el sello de tiempo como atributo no firmado `signature-time-stamp` si lo recibe; `timestamp-client.js` es lo único de `certificate` que usa la red: manda a `/api/timestamp` la huella SHA-256 de la firma en hexadecimal y devuelve los bytes del token RFC 3161; `buffer-global.js` es el único fichero que asigna `globalThis.Buffer` (paquete `buffer`) antes de cargar @signpdf; `certificate-store.js` guarda el certificado en su propia base de IndexedDB, sin la contraseña. En `files`, `store.js` guarda en IndexedDB los archivos, sus originales y el PDF firmado con certificado de cada archivo (almacenes `files`, `sources` y `signed`); `files/index.js` expone `saveSignedCopy` y `findSignedCopy` para el almacén `signed`. En `send`, `sign-requests-client.js` llama a `/api/sign-requests`, `send-store.js` guarda los envíos en `localStorage` (`clipito.sends`), `record-page.js` añade la página del registro de firma con pdf-lib y `qr.js` dibuja el QR en SVG |
| Shared | Ninguna todavía | |
| Platform | `web/src/sentry.js` | |
| Raíz de composición | `web/src/main.js`, `web/src/ask/index.js`, `web/src/fill/index.js`, `web/src/ocr/index.js`, `web/src/certificate/index.js`, `web/src/send/index.js`, `web/src/send/signer-page.js`, `web/src/prototype/app.js` | `main.js` arranca Sentry y la interfaz; `ask/index.js` crea los clientes de `/api/ask` y `/api/feedback`, el contador de uso, la vista, el almacén de la clave propia (`own-key-store.js`) y su vista (`own-key-view.js`), y conecta las vistas con los servicios y el almacén; `fill/index.js` crea el almacén de *Tus datos*, el cliente de `/api/me` y la vista, y registra sus acciones; `ocr/index.js` conecta el servicio de `ocr` con la decodificación de la foto y el OCR; `certificate/index.js` crea el almacén y la vista del certificado y el cliente de `/api/timestamp`, recibe de `app.js` lo que necesita del documento y orquesta la firma; `send/index.js` crea el cliente, el almacén de envíos y las vistas de *Enviar* y de la pestaña *Móvil* (`phone-view.js`), y consulta el estado de los envíos que esperan; `send/signer-page.js` es la raíz de `/firmar/`: lee el token del fragmento, arranca Sentry, abre el PDF con `pdf/index.js` y compone el firmado; `app.js` registra las acciones y arranca la caja y `fill`, y orquesta el PDF firmado guardado: pasa a `certificate` el `keepSigned` del host, que lo guarda con `saveSignedCopy` en el almacén `signed` de `files`, y al abrir un archivo lo lee con `findSignedCopy` y lo devuelve a `certificate` con `rememberSignedPdf` |
| Pruebas | `web/src/**/*.test.js`, `web/landing/*.test.js`, `web/src/test-support/` | Vitest con jsdom, junto al código |

## Fuera de las capas

- `shared/tools.json`: contrato de datos con las acciones que la caja de peticiones puede pedir. Lo leen la web, la API y la evaluación.
- `loadtest/`: prueba de carga. Lanza peticiones contra la API por HTTP y no importa `api/`, `evals/` ni `scripts/`.
- `evals/`: dataset y scripts de evaluación. Llaman a la API por HTTP y pueden importar de `api/` constantes y funciones puras (prompts, modelo, precios) para medir con lo mismo que usa la API; no importan routers ni `wiring.py`.
- `e2e/`: pruebas de punta a punta con Playwright. Usan la web construida y una API falsa con `page.route`; no importan `web/src/` ni `api/`.
- `scripts/`: herramientas que se lanzan a mano o desde una Action de GitHub. Hablan con servicios externos por HTTP y no importan `api/` ni `evals/`.

## Módulos

- Cómo se reconoce un módulo: en la API, un subpaquete de `api/` que expone `router`, en su `__init__.py` o en `router.py`; `api/main.py` lo incluye al arrancar. En la web, una carpeta bajo `web/src/` con su `index.js`: `ask`, `pdf`, `files`, `fill`, `sign`, `certificate`, `motion`, `download`, `ocr` y `send`.
- API pública: el `router` de cada módulo. `api/guards/` expone además `pii.mask`, `pii.unmask`, `topic.check`, `topic.mentions_document`, `topic.names_document`, `topic.asks_off_topic`, `output.validate` y `output.check_answer`, que usa `topic.names_document` y `topic.asks_off_topic`. `api/ask/` usa `pii.mask`, `topic.check`, `output.validate` y `output.check_answer` a través de su adaptador de infraestructura; `pii.unmask` no lo usa: la aplicación restaura en las entradas de las herramientas solo los marcadores cuyo valor está en la petición (`unmask_tool_inputs` de `api/ask/domain.py`), y `answer` y `ask_user` conservan enmascarados los datos que enmascara la API. `api/ask/` expone además `warm_up`, que `api/main.py` lanza en producción, y `ai_status` y `doubtful_this_month`, que lee `api/health/`. `api/sign_requests/` expone además, en su `__init__.py`, `delete_sent_files`, `SignStoreUnavailable` y `SignNotConfigured`, que usa `api/me` para borrar los envíos de un id de cliente, y `purge_expired` y `purge_expired_if_due`, que `api/main.py` llama al arrancar y tras `/healthz`. `api/timestamp/` expone además `seal_digest`, `SealedDigest` y `TimestampUnavailable`: `seal_digest` sella una huella con el caso de uso `SealDigest`, sin el cupo diario, y lo usa el adaptador `timestamp_seal.py` de `api/sign_requests/`.
- API pública en la web: el `index.js` de cada módulo; `pdf` expone además `view.js`, `strings.js` y `pdf.css`; `sign`, `strings.js` y `sign.css`, y `download`, `strings.js` y `download.css`. `motion` expone `index.js` y `motion.css`. El `index.js` de `pdf` incluye la lectura del texto y de los campos de una página (`findPageText`, `findFormFields`) y su geometría (`pageGeometry`), que usa `fill`, y `findSignSpots`, que usa `sign`, y la conversión de documentos (`isDocument` y `convertDocument`, que usa `app.js`, y `MAX_CONVERT_BYTES`). `fill` expone solo `index.js`, y `certificate`, `index.js` y `strings.js`. `ocr` expone solo `index.js` (`isPhoto`, `convertPhoto`, `findImageText` y `HEIC_UNSUPPORTED`), y solo lo importa `pdf`; el `index.js` de `pdf` añade `findPageReading`, que lee una página y pasa por el OCR si es un escaneo. `files/index.js` avisa con `onSourcesRemoved` de los originales que borra; el `index.js` de `pdf` cierra los que no tienen una página en pantalla (`closePdf`: destruye su documento de pdf.js y olvida sus bytes y su contraseña) y avisa con `onPdfClosed` a `view.js`, que suelta sus canvas. Tras cada paso de la caja que cambia el documento, `ask/index.js` llama a `noteAiChange` del `index.js` de `pdf`, que lo apunta en los originales del documento en pantalla (también en IndexedDB, con `markSourceAi` de `files`), y `writer.js` escribe la marca de IA del art. 50.2 en los metadatos del PDF. `send` expone `index.js` y `send.css`; `send/signer-page.js` lo carga solo `web/firmar/index.html`. `files/index.js` añade `removeUnusedSources`, que usa `send/signer-page.js` para borrar el original que `pdf` guardó al abrir el documento; no avisa con `onSourcesRemoved`, porque ese documento sigue abierto en memoria. Solo `web/src/prototype/app.js` importa `ask`, `certificate` y `send`. Los módulos no importan `web/src/prototype/`.

## Framework

| Ruta impuesta | Rol | Restricción |
| --- | --- | --- |
| `api/main.py` (FastAPI) | Raíz de composición | Crea la app, el CORS, las métricas y los routers; sin lógica de negocio |
| `api/<módulo>/router.py` (FastAPI) | Presentación | Delgado: valida la forma, llama a un caso de uso y traduce el resultado |
| `web/index.html` (landing), `web/app/index.html` (app), `web/firmar/index.html` (quien firma) y las cuatro páginas legales (`web/legal.html`, `web/privacidad.html`, `web/cookies.html` y `web/condiciones.html`), las siete entradas de `web/vite.config.js`, y `web/src/main.js` (Vite) | Raíz de composición | Solo arranque |

## Intensidad y organización

- Intensidad:
  - `api/ask`: completa (límites diarios y coste)
  - `api/convert`: completa (tamaño, tipos y límites diarios)
  - `api/timestamp`: completa (formato de la huella y límites diarios)
  - `api/feedback`: ligera (valida la forma y guarda la puntuación en Langfuse, sin reglas de negocio)
  - `api/guards`: ligera
  - `api/me`: ligera
  - `api/sign_requests`: completa (una sola respuesta por envío, plazos de borrado, límites de tamaño y de creaciones)
  - `web`: ligera. Los límites y los guardrails de la caja de peticiones viven en la API.
- Organización: en la API, por módulo y capa (`api/<módulo>/<capa>`); en la web, por módulo y capa (`web/src/<módulo>/`), con las piezas comunes (`actions.js`, `client-id.js`, `sentry.js`) en `web/src/`.
- Nombres de archivo: `snake_case.py` en la API; `kebab-case.js` en la web, con las pruebas en `<nombre>.test.js`.
- Unidades por archivo: varias, agrupadas por capa.

## Estilo de los casos de uso

Clases con un método por intención (por ejemplo, `AnswerAsk.answer`), con sus dependencias inyectadas en el constructor desde `wiring.py`. El estilo es único en todos los módulos (R-PAR-08).

## Vocabulario de operaciones

Casos de uso, métodos, rutas y clientes de API se nombran con verbos del negocio, sin nombres genéricos de CRUD ni verbos del protocolo cuando el negocio tiene un término propio (R-EST-09). El término de cada operación se toma de las que ya existen en el código; uno nuevo se fija en el plan de su tarea, no aquí (R-EST-10).

- Verbo de lectura: `find`

## Errores de dominio

- Cómo se entregan (excepciones o valores de error): excepciones.
- Dónde vive el catálogo: en el `domain.py` de cada módulo, con fábricas por error (en `api/ask/domain.py`, `AskError` con `code`, `kind` y `message`; en `api/convert/domain.py`, `ConvertError`, y en `api/timestamp/domain.py`, `TimestampError`, con la misma forma; en `api/sign_requests/domain.py`, `SignRequestError` con `not_found`, `already_answered`, `not_signed`, `bad_document`, `too_large` y `rate_limited`).
- `kind` además de VALIDATION, NOT_FOUND y CONFLICT: `RATE_LIMITED`.
- Qué se hace fuera del dominio (protocolo, logs, trazabilidad): el router traduce cada `kind` a un código HTTP (VALIDATION 422, NOT_FOUND 404, CONFLICT 409, RATE_LIMITED 429). Un fallo de un servicio externo es un error técnico de aplicación (`ModelUnavailable` en `ask`, `FeedbackUnavailable` en `feedback`, `ConverterUnavailable` en `convert`, `TimestampUnavailable` en `timestamp`, `SignStoreUnavailable` en `sign_requests`, también sin clave de cifrado) que el router entrega como 502 con un mensaje genérico. En `sign_requests`, `SignNotConfigured` (producción sin `DATABASE_URL`) se entrega como 503 con `error: "not_configured"`. Su subclase `ModelKeyRejected` (el servicio rechaza la clave) se entrega como 401 si la petición trae clave propia en `X-Api-Key`, y como 502 si no. Ninguna respuesta ni log lleva claves ni detalles internos.

Una sola forma en todos los módulos (R-ERR-05). Si no hay nada decidido, la natural del lenguaje.

En la web:

- `ask` y el registro de acciones devuelven valores de resultado (`{ ok: false, reason, message }`), y el cliente de `send` también (`{ ok: false, reason }`); el motivo común `not_available` vive en `web/src/actions.js`. El cliente de la API convierte los fallos de red y los códigos inesperados en resultados, no en excepciones.
- `pdf` lanza `PdfError` con un `code` estable y la causa, con su catálogo en `web/src/pdf/errors.js`; una foto que no se puede abrir da `bad_image`, y una .heic que no se puede decodificar porque no carga el decodificador (sin WebAssembly o sin la librería), `heic_unsupported`.
- `certificate` lanza `CertificateError` con un `code` estable (`wrong_password`, `no_private_key`, `expired`, `not_certificate`, `unsupported_key`, `storage_failed`) y la causa, con su catálogo en `web/src/certificate/errors.js`. `certificate/index.js` muestra su mensaje en el panel; un fallo al guardar el certificado avisa y no para la firma.
- Fuera del dominio: la vista muestra el mensaje; una excepción inesperada va a Sentry (`captureError`) y la persona ve un aviso genérico.

## Verificación de fronteras

### API

- Herramienta: import-linter, configurado en `.importlinter` e instalado con `api/requirements-dev.txt`. Sus contratos: las capas de `api.ask` (router, aplicación, dominio); el dominio de `ask` sin frameworks, SDKs ni infraestructura; la aplicación de `ask` y la de `feedback` sin infraestructura, router, FastAPI ni SDKs; ni `api.guards` ni `api.feedback` importan `api.ask`; las capas de `api.sign_requests` (router, aplicación, dominio); su dominio sin FastAPI, Pydantic, psycopg, cryptography ni infraestructura; su aplicación sin infraestructura, router, FastAPI, psycopg ni cryptography; `api.me` importa `api.sign_requests` solo por su paquete; las capas de `api.convert` (router, aplicación, dominio); el dominio de `convert` sin FastAPI, Pydantic, httpx, `python_multipart` ni infraestructura; su aplicación sin infraestructura, router, FastAPI, httpx ni `python_multipart`; `api.convert` no importa `api.ask`; las capas de `api.timestamp` (router, aplicación, dominio); el dominio de `timestamp` sin FastAPI, Pydantic, httpx, asn1crypto ni infraestructura; su aplicación sin infraestructura, router, FastAPI, httpx ni asn1crypto; `api.timestamp` no importa `api.ask`, `api.convert` ni `api.sign_requests`; `api.sign_requests` no importa el router de `api.timestamp`, y su aplicación y su dominio no importan `api.timestamp`.
- Comando: `lint-imports`, desde la raíz.

### Web

- Herramienta: dependency-cruiser, con las reglas en `web/.dependency-cruiser.cjs`: sin ciclos; nadie importa `main.js`; los módulos no importan el prototipo; desde fuera de `pdf`, `files`, `ask`, `fill`, `sign`, `certificate`, `motion`, `download`, `ocr` y `send` solo se usa su API pública; ni `motion` ni `download` importan nada de `web/src/` fuera de su carpeta; `pdf` y `files` no importan `sign`, y `sign` usa `pdf` y `files` solo por su `index.js`; `sign/spots.js`, `sign/items.js` y `sign/group.js` no importan nada; `actions.js` solo importa `shared/tools.json`. En `ask`, el servicio solo importa `actions.js`, la vista no importa infraestructura ni servicios, la infraestructura no importa capas superiores y solo `app.js` importa el módulo. En `fill`, el servicio no importa nada de `web/src/`, la vista no importa infraestructura, `pdf` ni `files`, y la infraestructura no importa la vista, `index.js`, las piezas comunes ni otros módulos. En `certificate`, `service.js` y `errors.js` no importan nada de `web/src/` salvo `errors.js`; la vista no importa la infraestructura, `pdf`, `files`, `sign`, `fill`, `ask` ni `sentry.js`; la infraestructura (`p12-reader.js`, `pdf-signer.js`, `certificate-store.js` y `timestamp-client.js`) no importa la vista, el servicio, `index.js`, `strings.js`, las piezas comunes ni otros módulos, y solo `app.js` importa el módulo. `buffer-global.js` queda fuera de esa regla: solo importa el paquete `buffer`. En `ocr`, solo `pdf` importa el módulo, `ocr` no importa otros módulos ni `actions.js`, `sentry.js`, `client-id.js` o `main.js`, y el servicio no importa nada de `web/src/`. En `send`, solo `app.js` importa el módulo y nadie importa `signer-page.js`; ningún otro módulo importa `send`; `service.js` no importa nada de `web/src/`; las vistas no importan la infraestructura de `send`, las piezas comunes ni otros módulos salvo `pdf` y `motion`; la infraestructura (`sign-requests-client.js`, `send-store.js`, `record-page.js` y `qr.js`) no importa capas superiores, piezas comunes ni otros módulos; y `send` usa `pdf` y `motion`, y `files/index.js` solo desde `signer-page.js`.
- Comando: `npm run lint:deps` (o `npm run deps`, que hace lo mismo), desde `web/`, con Node 24.

El CI (`.github/workflows/ci.yml`) ejecuta los dos comandos en cada pull request: `lint-imports` en el job `api` y `npm run deps` en el job `web`.

**R-EST-06 (DEF)** El proyecto DEBERÍA verificar en integración continua las reglas R-GEN-04, R-DOM-01, R-PRE-04, R-SHR-01 y R-EST-02 con una herramienta automática de análisis de dependencias del ecosistema del proyecto, configurada con contratos de capas y de importaciones prohibidas sobre las rutas del mapa.

La herramienta la elige el proyecto según su stack. El agente anota aquí cómo se instala y qué comando la ejecuta.

## Excepciones y decisiones

Cualquier salto de un INV o desviación de un DEBERÍA se registra aquí.

| Fecha | Regla | Decisión | Motivo |
| --- | --- | --- | --- |
| 2026-12-14 | R-ERR-05 | En la web, `ask` entrega los errores como valores de resultado y `pdf` como excepciones `PdfError` | El registro de acciones ya devolvía resultados; `pdf` envuelve las excepciones de pdf.js y pdf-lib conservando la causa |
| 2026-12-14 | R-GEN-05 | `api/guards` sigue en variante ligera aunque tiene reglas (patrones de tema, validación de la salida) | Lo usa `api/ask` como pieza técnica a través de su adaptador; pasa a completa si gana casos de uso propios |
| 2026-12-14 | R-GEN-05 | `web/src/fill` sigue en variante ligera aunque `fill/service.js` tiene reglas (qué etiquetas piden cada dato, qué huecos son de quien rellena) | Las reglas son funciones puras, sin DOM ni red, y dependency-cruiser impide que `service.js` importe nada de `web/src/`; pasa a completa si gana casos de uso propios |
| 2026-12-14 | R-GEN-05 | `web/src/certificate` sigue en variante ligera aunque `certificate/service.js` tiene reglas (validez del certificado, si una firma sigue valiendo tras editar) | Las reglas son funciones puras y dependency-cruiser impide que `service.js` importe nada de `web/src/` salvo `errors.js`; pasa a completa si gana casos de uso propios |
