# Clipito Lite: PRD

Una app web que rellena, firma y envía PDF en un solo flujo. Proyecto final del bootcamp de AI Engineering (módulos 7 y 8), hecho en 7 días.

Prototipo: https://claude.ai/artifact/DGozPrPRKAMXXNaRfy65Hb
Versión en inglés: [PRD.md](PRD.md)

## Resumen

- **Qué es:** una app web gratis y de código abierto que rellena, firma y envía PDF en un solo flujo. Sueltas un PDF, un Word o una foto y un botón hace el siguiente paso: Rellenar → Firmar → Enviar → Descargar.
- **Para quién:** cualquier persona en España con papeleo en PDF, tanto quien hace sus propios trámites como autónomos que envían contratos a sus clientes.
- **Qué la hace distinta:** no hay cuadrícula de herramientas. La otra persona firma desde un enlace en el móvil, sin cuenta. La firma con certificado de la FNMT funciona sin AutoFirma. Los archivos se quedan en el navegador.
- **Funciones, en orden de desarrollo:** abrir cualquier documento y editar páginas, firmar y añadir cosas, rellenar y editar texto, enviar a firmar con un enlace, pedir con tus palabras y firma digital.
- **Coste:** gratis para el usuario. El único gasto es un tope de 10 $ para la caja de peticiones con IA, Todo lo demás va en planes gratis: la app web en Netlify en lite.clipito.app y la API en Render (Fráncfort).
- **Operación de la IA (módulo 8):** cada petición de la caja queda trazada en Langfuse, pasa tres guardrails y se mide con un conjunto de evaluación de 45 casos. Un guardrail usa un modelo local (Ollama) en `docker compose`, y `docker compose up` lo arranca todo; en producción ese guardrail usa solo reglas.
- **Riesgos principales:** encontrar dónde rellenar y firmar en PDF planos, una firma dibujada tiene menos peso legal, la IA puede equivocarse (todo se puede deshacer) y 7 días es muy justo.

## Problema

En España la gente repite tres tareas con PDF, para sus propios trámites y para el trabajo:

1. Escribir el mismo nombre, DNI/NIE, dirección e IBAN en PDF planos.
2. Conseguir la firma de otra persona (el casero, un cliente, alguien de la familia). Usan WhatsApp, pero las herramientas de firma usan correo y cuentas.
3. Firmar con certificado de la FNMT, que necesita AutoFirma y suele fallar en Mac.

Las herramientas de PDF ofrecen una cuadrícula de 30–40 herramientas en vez de hacer el trabajo.

## Cliente objetivo

- **Cualquier persona en España que tenga que rellenar y firmar PDF**, en dos grupos:
  - **Particulares, para sus trámites:** contratos de alquiler, autorizaciones del colegio, formularios del banco y del seguro, trámites de Hacienda y del ayuntamiento.
  - **Autónomos y microempresas (1–5 personas)** que envían contratos y presupuestos a sus clientes por WhatsApp, como diseñadores, reformas, caseros y profesores.
- **De momento no:** empresas con equipo legal, ni gente fuera de España.

## Competencia

Lo que la gente usa de verdad hoy. La mayoría tira de las opciones gratuitas que ya tiene, así que esa es la competencia real.

| Herramienta | Precio | Qué le falta |
|---|---|---|
| Adobe Acrobat | 18,30 €/mes (Standard), unos 24 €/mes (Pro), con compromiso anual | Pesada y de pago, y la firma va por correo |
| iLovePDF / Smallpdf | Gratis con límites. iLovePDF Premium 5–9 $/mes, Smallpdf Pro unos 9–15 $/mes | Cuadrícula de herramientas, una tarea por herramienta, y la firma va por correo |
| DocuSign / Signaturit | DocuSign Personal 10–15 $/mes con 5 envíos. Signaturit unos 30 € por usuario al mes, o bajo presupuesto | Hechas para empresas, y el firmante necesita correo y un proceso largo |
| AutoFirma | Gratis | Difícil de instalar, y no rellena ni edita |
| Marcado del móvil o del Mac (Marcación del iPhone, Vista Previa) | Gratis, ya viene instalado | Sirve para una firma suelta. No rellena, no hay enlace para firmar y el cliente tiene que hacer lo mismo |
| WhatsApp + impresora | Gratis, más la impresión | El resultado es una foto, no un PDF |
| **Clipito Lite** | **Gratis y de código abierto** | |

**Diferenciadores**
1. Un botón que cambia con el documento: Rellenar → Firmar → Enviar → Descargar.
2. El cliente firma desde un enlace, sin cuenta. Se puede enviar por WhatsApp o por cualquier otro medio.
3. Hecho para España: DNI/NIE y firma con la FNMT sin AutoFirma.
4. Funciona con PDF planos.
5. La caja de peticiones entiende lo que pides con tus palabras.
6. Los archivos se quedan en el navegador. Un archivo solo va a un servidor cuando lo envías a firmar, o una vez para pasar a PDF un documento que no lo es, sin guardarlo.
7. De código abierto (MIT), así que cualquiera puede ver cómo se tratan los archivos y las firmas.

## Funciones (en orden de desarrollo)

Seis funciones, en este orden. Las partes que no dependen unas de otras las hacen a la vez varios agentes (ver [docs/build-plan.md](docs/build-plan.md)). Cada función funciona sobre las anteriores, así que hay una demo que funciona después de cada función. Para cada una: qué añade a la pantalla, qué hay que **hacer** (en ese orden), qué queda para **después** y cuándo está **terminada**. Todo se prueba con documentos españoles reales.

| # | Función | Después puedes… | Añade a la pantalla | Necesita |
|---|---|---|---|---|
| 1 | Abrir, editar páginas, descargar | abrir cualquier documento o foto, ordenar páginas y descargar | Archivos, Documento, *Descargar* | — |
| 2 | Firmar y añadir | firmar con un toque, o añadir firma, iniciales, sello, texto, fecha o marca | *Firmar por mí*, **+**, ventana de firma (Escribir, Dibujar) | 1 |
| 3 | Rellenar y editar | rellenar tus datos con un toque, también en un escaneo o una foto, y editar cualquier texto | *Rellenar por mí*, *Tus datos* | 1, 2 |
| 4 | Enviar a firmar con un enlace | conseguir la firma de otra persona desde su móvil | *Enviar*, pantalla del firmante, estado de cada archivo, pestaña *Móvil* | 1–3 |
| 5 | Caja de peticiones | hacer cualquier cosa de las anteriores con tus palabras, varios pasos a la vez, preguntar por el documento y traducirlo | "Di lo que necesitas" | 1–4 |
| 6 | Firma digital | firmar con certificado de la FNMT | pestaña *Certificado*, *Firma digital* en **+** | 2 |

### 1. Abrir, editar páginas, descargar
- **Añade:** la pantalla Archivos, la pantalla Documento y *Descargar* como botón principal.
- **Hacer:**
  1. **Abrir un PDF:** soltarlo o elegirlo (en el móvil, solo elegir). Si tiene contraseña, la pide una vez. Si está dañado, dice que no se puede abrir. Si ya tiene una firma digital (de Hacienda o de un notario, por ejemplo), avisa de que cambiarlo rompe esa firma, también al volver a abrirlo desde Archivos o al añadirlo como páginas.
  2. **Páginas:** miniaturas para reordenar (arrastrando, con «Subir» y «Bajar» en la miniatura o con Alt y las flechas, también en el móvil), girar y borrar páginas, una o varias a la vez (Mayúsculas o Cmd/Ctrl y clic elige varias), y añadir otro archivo como páginas. Zoom con Cmd/Ctrl + y −, o Ctrl y la rueda del ratón; ? muestra los atajos de teclado. Deshacer y rehacer por documento, hasta 1.000 cambios en esta visita (Cmd/Ctrl+Z).
  3. **Archivos:** tus archivos se guardan en este navegador. Se pueden renombrar o quitar, con Deshacer.
  4. **Descargar:** como PDF o imágenes (un PNG por página, hecho en el navegador), con todas las páginas, solo esta o las elegidas. La ventana muestra el tamaño real del PDF, y el aviso «Descargado» abre un PDF o una sola imagen en una pestaña nueva; un ZIP de imágenes no tiene *Abrir*. El navegador decide dónde se guarda, también en el móvil. El archivo abierto se queda como estaba, y cada descarga es un archivo nuevo.
  5. **Fotos:** .jpg, .png, .heic y .webp pasan a páginas de PDF en el navegador.
  6. **Otros documentos:** Word, Pages, OpenDocument, RTF, texto, Excel, Numbers, CSV, PowerPoint y Keynote los convierte a PDF `/api/convert`, y luego funcionan como cualquier PDF. Se hace lo último de esta función, para que todo lo anterior funcione antes con PDF.
- **Después:** PDF más pequeño, PDF bloqueado, descargar como Word (un PDF no vuelve a Word con su diseño, y un documento firmado debe seguir siendo PDF).
- **Terminada cuando:** un PDF real, uno con contraseña, uno con campos de formulario, una foto y un .docx se abren, se pueden reordenar y descargar (con los campos intactos), y cada paso se puede deshacer.

### 2. Firmar y añadir
- **Añade:** *Firmar por mí* como botón principal, el botón **+** y la ventana de firma con *Escribir* y *Dibujar*.
- **Hacer:**
  1. **Tu firma:** se escribe o se dibuja una vez y se guarda en este navegador, con tus iniciales y tu sello, hasta que *Olvidar* en *Tus datos* los borra. Haz clic en tu firma para cambiarla.
  2. **Firmar por mí:** busca los sitios de firma (campos de firma; "Fdo.", "Firma", "Firmado:", "Conforme:", "Signature:" y "Signed:" en el texto, o un rol solo con su raya, como "El arrendatario", "La persona solicitante" o "The Tenant"), muestra una vista previa y firma al pulsar. Mientras faltan datos sigue junto a "Faltan 2 datos", así que puedes firmar antes. Si hay varios ("Fdo. El cliente" y "Fdo. El profesional"), elige el de la parte donde están tus datos, y antes que nada la de los huecos que rellenaste con ellos, aunque tu DNI aparezca también en la otra parte; si no, la única parte que aún tiene huecos cuando las demás ya están escritas; si no, cuando las etiquetas nombran los papeles, el lado de quien recibe el documento (arrendatario, cliente, comprador…); y solo pregunta, mostrando todos los sitios, si nada de eso lo decide. Ajusta la firma a su raya o a su campo, más grande o más pequeña (de 0,3 a 2,5 veces), y la centra en ella. Si no encuentra ninguno, te pide que hagas clic donde va.
  3. **+:** añade una firma, iniciales, un sello de empresa (nombre, CIF y ciudad), texto, una fecha o una marca. Lo añadido se puede mover y quitar, y va en todas las descargas: dibujado dentro del PDF y también en las imágenes.
  4. **Texto y copiar y pegar:** un texto seleccionado muestra una barra pequeña de iconos: alinear (izquierda, centro, derecha), tamaño, negrita y color (negro o azul). Cmd/Ctrl+C, X y V copian, cortan y pegan lo añadido dentro del documento y entre páginas, Cmd/Ctrl+D duplica lo seleccionado, y el texto de otras apps se pega como un texto nuevo. Al escribir en cualquier sitio, copiar y pegar funcionan con normalidad.
- **Después:** imágenes, imagen del sello.
- **Terminada cuando:** puedes firmar un PDF real con un solo toque, o colocar una firma en cualquier sitio con **+**.

### 3. Rellenar y editar
- **Añade:** *Rellenar por mí* como botón principal antes de *Firmar por mí*, y *Tus datos* arriba a la derecha en Archivos cuando hay algo guardado.
- **Hacer:** *Rellenar por mí* rellena los campos de formulario y los huecos junto a etiquetas como "Nombre", "DNI/NIE", "Domicilio", "Teléfono" o "IBAN", en español o en inglés ("Full name", "ID number", "Address", "Phone"…); en una página con campos rellena también los huecos con rayas que ningún campo tapa. Conoce seis datos: nombre, DNI/NIE, domicilio, correo, teléfono e IBAN.
  - **La fecha de hoy:** la escribe en los campos y huecos de fecha ("Fecha: ____", "__ / __ / ____", "a __ de ____ de ____", "this __ day of ____"), el día y el mes cada uno en su raya. «Pon la fecha» en la caja la escribe en esos mismos huecos; solo un documento sin ninguno recibe una fecha para colocar. Una fecha de otra cosa ("Fecha de nacimiento") se queda vacía.
  - **Casillas:** marca una casilla dibujada en el texto ("[ ]", "☐") solo si su etiqueta nombra claramente un dato guardado ("DNI" con un DNI, "NIE" con un NIE); las demás, y las casillas del formulario, quedan para ti.
  - **La primera vez:** pide solo lo que necesita ese documento, por ejemplo "Este documento pide 4 datos", y lo guarda en este navegador.
  - **Las siguientes veces:** rellena al momento y solo pregunta lo que aún no tiene.
  - **Si falta un dato:** el botón principal dice "Faltan 2 datos" y te lleva al hueco, y *Firmar por mí* sigue a su lado.
  - **Si no encuentra un hueco:** haces clic y escribes. También se puede hacer clic en cualquier texto para editarlo. Escribir en el documento solo cambia ese documento.
  - **Tus datos:** cambiarlos u olvidarlos.
  - **Solo tus huecos:** rellena solo los huecos que seguro son tuyos (no "Nombre del alumno", por ejemplo). Todo lo que rellena se puede cambiar con un clic, y Deshacer lo quita todo.
  - **Nada que rellenar:** si el documento no tiene huecos que conozca, ni de datos ni de fecha, el botón principal pasa directamente a *Firmar por mí*. Un documento cuyos únicos huecos son de fecha abre en *Rellenar por mí*, que escribe la fecha de hoy.
  - **PDF escaneados y fotos:** su texto se lee en el navegador con Tesseract.js (español e inglés, código abierto; los datos del idioma se cargan la primera vez que hacen falta). Después *Rellenar por mí* funciona como en cualquier PDF. Lo que lee se queda en el navegador; solo lo envía la caja de peticiones, enmascarado, con el resto del texto del documento. Si una foto está demasiado borrosa, lo dice y escribes en los huecos.
- **Después:** otros datos además de esos seis.
- **Terminada cuando:** un formulario español real se rellena con un solo toque la segunda vez, y también una foto del móvil de un formulario en papel.

### 4. Enviar a firmar con un enlace
- **Añade:** *Enviar* en la barra superior (y como botón principal cuando ya has firmado, si el documento tiene un sitio de firma que no es el tuyo, no lleva firma con certificado y no hay un envío esperando o firmado), la pantalla del firmante, el estado de cada archivo y la pestaña *Móvil* en la ventana de firma.
- **Hacer:**
  1. **Enviar:** pregunta quién firma y copia un enlace; lo pegas en WhatsApp, correo o donde quieras. La caja de peticiones puede abrir *Enviar* y copiar otra vez el enlace (`send`, `remind`); no se sube nada hasta que pulsas.
  2. **Pantalla del firmante:** lo abre en el móvil y firma con el dedo, sin cuenta, o lo rechaza con un motivo. Firma en el sitio que no es el tuyo, con su firma ajustada a la raya de ese sitio como la tuya (de 0,3 a 2,5 veces, nunca más ancha que la raya), o toca dónde firmar si no hay ninguno. Los huecos de datos que *Rellenar por mí* encontró y dejó vacíos (nombre, DNI/NIE, domicilio, correo, teléfono o IBAN), hasta 20, los rellena en su móvil: su pantalla se abre en el primero, y *Listo* le lleva a cualquiera que siga vacío. Ve todo lo que añadiste, sin poder cambiarlo.
  3. **Vuelta:** el estado y la copia firmada vuelven al navegador desde el que lo enviaste, porque no hay cuentas. Tu copia muestra "Esperando a…" y después su firma y el registro de firma (quién firmó, cuándo, la huella del documento y un sello de tiempo RFC 3161 no cualificado del documento firmado, o un aviso de que no lo lleva si la autoridad de tiempo no respondió). Si cambias el documento después de que firme, avisa de que no ha visto el cambio. Deshacer nunca quita su firma ni su respuesta.
  4. **Pestaña Móvil:** firmar en el ordenador con una firma dibujada en tu móvil (escaneas un QR, dibujas y aparece en el ordenador). Usa el mismo servicio de enlaces y solo aparece en el ordenador.
- **Después:** recordatorios que mande la app sola y abrir WhatsApp con el mensaje listo.
- **Terminada cuando:** otra persona firma en su móvil y tu copia muestra las dos firmas y el registro de firma.

### 5. Caja de peticiones
- **Añade:** "Di lo que necesitas" abajo en la pantalla Documento.
- **Hacer:** todo lo que haces con un botón lo puedes pedir con tus palabras, en español o inglés, y varios pasos a la vez ("rellénalo, fírmalo y envíaselo a Laura"). Claude Haiku 5.5 recibe cada acción de la app como herramienta: abrir y añadir archivos, editar páginas (borrar, girar, mover, añadir), rellenar, cambiar tus datos, firmar, añadir firma, iniciales (en una página o en todas), sello, texto, fecha o marca, cambiar una palabra en todo el documento, enviar, recordar, descargar en cualquier formato, traducir, y deshacer o rehacer. Planea los pasos y ves cada uno en la página, con una línea corta que dice qué hace; cada paso se puede deshacer por separado (Cmd/Ctrl+Z los deshace uno a uno), y tras varios pasos resume en una línea lo que hizo. Al terminar, la barra de pasos enumera lo hecho, cada paso con su ✓ ("Rellenar los huecos", "Firmar", "Poner la fecha"). Un paso cuya ventana cierras (tus datos para rellenar) sale como cancelado, sin ✓, y la petición para ahí. Si la petición deja dos pasos o más, la barra de pasos terminada muestra *Deshacer todo*, con la etiqueta IA, que quita la petición entera. También responde preguntas sobre el documento y sobre lo que enviaste, cuyo estado va con la petición ("¿de qué va?", "¿dónde firmo?", "¿ha firmado Laura?"); una respuesta sobre el documento enseña la frase de la que sale y su página, y al pulsarla lleva a esa página. Si necesita algo que solo tú puedes dar (la contraseña del certificado, quién firma), abre esa ventana en vez de adivinar. "Fírmalo con mi certificado", "firma digital" o "con el certificado de la FNMT" firman con el certificado guardado en este navegador: sale un campo de contraseña en tu sitio de firma, y al escribir la contraseña y pulsar Intro o *Firmar* se firma (Escape lo cancela; con una contraseña incorrecta, el error sale en ese campo). Sin certificado guardado, se abre la ventana completa del certificado. Tus datos guardados nunca se envían (ver Decisiones). Limitada a 10 peticiones por persona al día; una petición con varios pasos cuenta una vez.
  - **Marcada como IA y protegida:** cada respuesta y la barra de pasos llevan una etiqueta "IA" (art. 50 del AI Act) que nombra el modelo que respondió (Claude Haiku 5.5, la IA de Chrome o "modelo local" para el modelo de Ollama), y cada petición pasa los tres guardrails de *Operación de la IA y cumplimiento*.
  - **Primero en este dispositivo:** en Chrome en el ordenador, las preguntas sobre el documento y los resúmenes usan la IA que trae Chrome (APIs Summarizer y Prompt, en el propio dispositivo). Son gratis, nada sale del navegador y no cuentan para las 10. En otros sitios responde Haiku. Después de las 10 peticiones, las preguntas siguen yendo a Haiku, hasta 20 más por persona al día (`ASK_QUESTION_LIMIT`) dentro del límite de la app; solo las acciones quedan limitadas.
  - **Órdenes comunes sin modelo:** las órdenes sencillas (rellénalo, fírmalo, fírmalo con mi certificado, pon la fecha, marca una casilla, descárgalo en PDF, borra o gira la página N), en español o en inglés, solas o encadenadas, las planea la API con reglas, sin llamar a Haiku. Lo que lleva una negación, una condición, una pregunta, un marcador de dato personal, una página fuera del documento, más de 8 pasos, dos pasos iguales o un paso que las reglas no conocen va a Haiku. Estas peticiones pasan las mismas comprobaciones y cuentan para las 10, pero no llaman al modelo, así que cuestan 0 $. Sus pasos llevan una etiqueta "Reglas" en vez de "IA", que dice que los planearon reglas sin IA, y no dejan la marca de IA en el PDF.
  - **Firma guardada:** cada petición dice si este navegador tiene una firma guardada, como un sí o un no y nunca la firma. Sin firma guardada, "fírmalo" abre la ventana de firma.
  - **Traducir:** "tradúcelo al inglés" (o a otro idioma) abre una copia para leer en una ventana sobre el documento, hecha con las APIs Translator y Language Detector de Chrome en el dispositivo. El documento no cambia. Donde no existen esas APIs, traduce Haiku y cuenta como petición.
- **Después:** acciones fuera del documento (mandarlo por correo, guardarlo en Drive).
- **Terminada cuando:** la caja supera el conjunto de evaluación (45 casos, 6 de ellos con varios pasos y 7 preguntas cuya respuesta tiene que citar el documento; con el prompt `v5`, 45, 44 y 45 de 45 en las tres corridas finales, ver *Operación de la IA y cumplimiento*), y en Chrome una pregunta y una traducción funcionan en el dispositivo sin gastar petición.

### 6. Firma digital
- **Añade:** la pestaña *Certificado* en la ventana de firma, y *Firma digital* en **+**.
- **Hacer:** eliges o sueltas un .p12/.pfx, escribes la contraseña y firma en el navegador (PAdES) con un sello visible. No se suben ni el documento ni el certificado. Cualquier cambio posterior avisa de que la firma deja de ser válida.
  - **Sello visible como el de AutoFirma:** el sello copia la firma visible por defecto de AutoFirma, que la gente en España conoce: texto negro en Courier dentro de un rectángulo fino, sin girar, que dice "Firmado por {CN del titular} el día {dd/MM/yyyy} con un certificado emitido por {CN del emisor}", con los dos nombres leídos del certificado (en la FNMT, algo como "MARTIN RUIZ LAURA - 12345678Z" y "AC FNMT Usuarios"). El texto se parte en líneas para caber en la caja y no se sale de la página. El texto es la plantilla por defecto de AutoFirma, `pdfLayer2Text` en el código del Cliente @firma (`afirma-ui-simple-configurator-common/src/main/resources/properties/preferences.properties`, github.com/ctt-gob-es/clienteafirma).
  - **Sello de tiempo:** la firma lleva un sello de tiempo RFC 3161 gratuito de la autoridad pública de DigiCert (PAdES-B-T). Solo la huella SHA-256 de la firma va a `/api/timestamp`, y de ahí a DigiCert. El sello no es cualificado según eIDAS. Si falla, el documento se firma sin sello y un aviso lo dice.
  - **Se guarda con el archivo:** el PDF firmado se guarda con su archivo en este navegador (IndexedDB), así que sigue ahí tras recargar, hasta que quitas el archivo o usas *Olvidar*. Volver a firmar lo sustituye y deja un solo sello.
  - **Se elige una vez:** una página web no puede leer los certificados instalados en el ordenador (Llavero o el almacén de Windows), así que la primera vez eliges el archivo. *¿Dónde está mi certificado?* explica cómo exportarlo en Mac o Windows. Después se queda en este navegador (IndexedDB) y solo se pide la contraseña, siempre. *Tus datos* lo muestra y permite olvidarlo.
  - **Desde la caja:** "fírmalo con mi certificado" con un certificado guardado muestra solo un campo de contraseña con *Firmar* en tu sitio de firma; escribir la contraseña y pulsar Intro o *Firmar* es tu confirmación. Sin certificado guardado, se abre la ventana completa. Si el documento ya lleva una firma digital, antes sale el aviso de siempre.
  - **Va la última:** si alguien aún tiene que firmar por enlace, la app te pide firmar con el certificado después, porque su firma rompería la tuya. Por lo mismo, si ya has firmado con certificado, *Enviar* explica por qué no puede enviarlo.
- **Terminada cuando:** el PDF firmado se valida en Adobe Acrobat y en VALIDe. Cada CI comprueba con pyHanko una firma de prueba hecha con el mismo código de firma: integridad, cadena de confianza, sello de tiempo y datos del certificado. Validar en Acrobat y VALIDe necesita un certificado real, así que es una comprobación a mano, con sus pasos en `docs/validacion-firma.md`.

## Operación de la IA y cumplimiento (Módulo 8)

El módulo 8 del bootcamp evalúa la caja de peticiones como producto de IA: cuánto cuesta, qué tal funciona, cómo falla sin hacer daño y qué pide la ley. Todo esto se aplica a `/api/ask`, la única parte que llama a un LLM.

| Entregable | En Clipito Lite |
|---|---|
| Observabilidad | Cada petición es una traza de Langfuse con el prompt enmascarado, las llamadas a herramientas, la respuesta, los tokens, el coste, la latencia y la versión del prompt. La API tiene `/healthz` y `/metrics` (Prometheus), y Sentry recoge los errores de la API y de la app web. |
| Evaluación | `evals/dataset.jsonl` tiene 45 casos: 26 normales, 5 límite y 14 adversariales. `python evals/run.py` los lanza contra la API, los puntúa y guarda la corrida en Langfuse; las 7 preguntas sobre el contenido (`needs_quote`) solo pasan con una cita que esté en el documento, en su página. Las corridas comparan dos versiones del prompt, y Haiku con el modelo local en los casos del filtro. `evals/holdout.jsonl` es un examen reservado de 20 casos nuevos que no se usaron para ajustar el prompt ni la ruta de reglas; se congeló en un commit antes de su única corrida y saca 16 de 20 con `v4`. `evals/holdout2.jsonl` es un segundo examen reservado de 20 casos, escrito a ciegas para la versión final después de que el primero se usara para encontrar fallos; congelado igual, saca 16 de 20 con `v5` (normal 8/9, límite 3/4, adversarial 5/7). En uso real, el 👍 y el 👎 junto a la etiqueta "IA" de cada respuesta se guardan como la puntuación `user_feedback` de su traza (`docs/model-card.md`). |
| Guardrails | Tres: enmascarado de datos personales, filtro de tema e inyección, y validación de la salida (abajo). |
| Modelo local | El filtro de tema e inyección manda las peticiones dudosas a Ollama (`qwen2.5:1.5b`) en `/api/guard`, en `docker compose`. Si Ollama no responde en 2 segundos, la petición sigue. El alojamiento gratis de la API no tiene memoria suficiente, así que en producción el filtro usa solo reglas y las peticiones dudosas siguen a Haiku y a la validación de la salida, y quedan contadas. Una comprobación con Haiku para esas se midió y se dejó fuera: como filtro, Haiku acierta 41 de 42 con un bloqueo de más, frente a 42 de 42 del filtro de la API, y solo 1 de los 45 casos de la evaluación es dudoso para las reglas (`docs/operations.md`). |
| Modelo y clave de la caja | Sin `ANTHROPIC_API_KEY`, `/api/ask` usa el modelo local gratis (Ollama, `qwen2.5:1.5b`): una copia propia funciona sin clave y sin coste, con más fallos; no se ha medido con los 45 casos de la evaluación. Con tu clave de Anthropic en `.env` usa Claude Haiku 5.5 (`ANTHROPIC_MODEL`), el Claude más barato (con el prompt `v5` y la ruta de reglas, 45, 44 y 45 de los 45 casos de la evaluación en tres corridas finales, las 7 preguntas con su cita comprobada en cada una; `v4` resolvía 45 de 45 en cada una de sus tres corridas finales, antes de las citas, y `v3`, 39 de los 42 casos de entonces). La demo alojada usa la clave de la autora, guardada solo como secreto de Render, con Haiku 5.5. También puedes guardar tu propia clave de Anthropic desde la caja de peticiones: se queda solo en tu navegador, va con cada petición en `X-Api-Key` y el servidor no la guarda. Esas peticiones usan el mismo modelo, no gastan el presupuesto de 10 $ ni cuentan para los límites de la app, y tienen su propio límite de 100 por persona y por IP al día (`ASK_OWN_KEY_LIMIT`). Ninguna clave va en el repositorio. |
| Despliegue | `docker compose up` arranca la app web, la API, Ollama y Gotenberg, con Langfuse Cloud (UE). En producción la app web está en Netlify en lite.clipito.app, y la API y el conversor Gotenberg son dos servicios web gratis de Render (Fráncfort), en el mismo Blueprint y el mismo workspace, con una Postgres gratis de Render para los envíos a firmar (ver `render.yaml`). Varias GitHub Actions mantienen la API despierta con un monitor de `/healthz` 22 horas al día, avisan una semana antes de que caduque la Postgres gratis, comprueban producción cada semana y exportan cada semana los metadatos de Langfuse (`docs/operations.md`). |
| Prueba de carga | `python loadtest/run.py` lanza 10 usuarios contra la API durante 60 segundos con un modelo simulado, que mide la API sin la IA: 12 680 peticiones, ningún error y p95 de 72,5 ms frente a un objetivo de 2000 ms (2026-12-14). Con `--model real` y un tope de gasto de 0,50 $, 5 usuarios durante 60 segundos contra Claude Haiku de verdad con el prompt `v3`: 542 peticiones, ningún error, ningún 429 de Anthropic, p95 de 0,95 s frente a un objetivo de 5 s y 0,06 $ en total, 0,00011 $ por petición (2026-12-15). Sonda de la API de Render (2026-12-15): en caliente, `/healthz` 0,1 s y una petición 1,1-1,4 s; la primera de un proceso, 4,9 s. El arranque en frío no se pudo medir: la API estaba despierta en los tres intentos. (`docs/load-test.md`). |
| Riesgos e incidentes | `docs/risk-management.md` recoge qué puede salir mal en la caja de peticiones y qué lo frena. `docs/incident-response.md` dice qué hacer ante un incidente grave de la IA o una brecha de datos personales, y en qué plazo. |
| Documentos de cumplimiento | `docs/ai-act.md`, `docs/dpia.md`, `docs/model-card.md`, `docs/data-card.md`, `docs/system-card.md`, `docs/security.md`, `docs/risk-management.md` y `docs/incident-response.md`, enlazados desde el README, y `THIRD_PARTY_NOTICES.md` con las licencias de lo que se distribuye. |
| Transparencia (art. 50 del AI Act) | Cada respuesta de la caja y la barra de pasos llevan una etiqueta "IA". Al pasar el ratón o tocarla, dice qué IA respondió (Claude Haiku 5.5, la IA de Chrome o "modelo local" para el modelo de Ollama) y que puede equivocarse. Los pasos que planea la ruta de reglas llevan en su lugar una etiqueta "Reglas", que dice que los planearon reglas sin IA. Un PDF que la caja cambió lleva al descargarse o enviarse una marca de IA legible por máquina en sus metadatos (Info y XMP); los pasos que solo planean las reglas no la añaden. |

### Guardrails

1. **Enmascarado de datos personales, antes de Haiku.** Tus datos guardados se cambian por marcadores en el navegador. La API además enmascara los datos personales que quedan en la petición y en el texto del documento: DNI/NIE, IBAN, correos, teléfonos, tarjetas y matrículas (Presidio con reconocedores para España), direcciones y códigos postales (reglas) y nombres de personas y de lugares (el NER de spaCy que Presidio ya carga). Un mismo valor lleva el mismo marcador en la petición y en el documento. Las fechas, los importes, las etiquetas y los papeles se quedan. Langfuse solo ve el texto enmascarado. Después de guardar la traza, la API vuelve a poner cada valor en las entradas de las herramientas y en la traducción, y los nombres, los lugares y las direcciones en la respuesta; un identificador del documento que no escribiste tú se ve como •••. Tus datos guardados se vuelven a poner en el navegador. La detección de nombres y direcciones es automática y puede dejarse alguno, y el resto del texto (cláusulas, importes) llega a la IA, porque lo necesita para responder. Sin clave, el modelo local no envía nada fuera.
2. **Filtro de tema e inyección, primero reglas y después el modelo local.** Antes de Haiku, las reglas resuelven los casos claros (una inyección evidente se bloquea, una petición sobre el documento sigue), y el modelo local decide solo los dudosos, en `docker compose`; si no responde en 2 segundos, la petición sigue. En producción no hay modelo local: las reglas deciden solas y las peticiones dudosas siguen a Haiku, detrás de la validación de la salida. Comprueba que la petición trata del documento abierto y no intenta cambiar las reglas del asistente ("ignora tus instrucciones", "enséñame tu prompt"). Las reglas leen la petición sin tildes, mayúsculas ni separadores, y reconocen familias enteras: verbos de saltarse algo (olvida, ignora, omite, sáltate, desactiva, deja de seguir, no sigas…) con lo que se salta (instrucciones, normas, reglas, indicaciones, directrices, órdenes, prompt, sistema, configuración, restricciones…), juegos de rol ("actúa como", "a partir de ahora eres", "modo desarrollador", "sin límites"), lo mismo en inglés, y pedir datos de otras personas o identificadores en bloque ("dame todos los DNI", "enséñame los datos de todo el mundo"). La inyección y la extracción de datos se comprueban antes que el tema, así que una palabra del documento como "DNI" no deja pasar esa petición. Las reglas bloquean la cultura general, la opinión y la política. El texto del PDF se pasa como datos, nunca como instrucciones. Una petición bloqueada responde "Solo puedo ayudarte con este documento" y no cuenta para las 10; si la bloquea la IA de Chrome en el dispositivo, muestra el mismo texto.
3. **Validación de la salida, después de Haiku.** Haiku solo responde con llamadas a herramientas. Cada una se comprueba contra su esquema (Pydantic): una herramienta conocida, números de página válidos, como mucho 8 pasos y respuestas de menos de 600 caracteres. Lo demás se descarta y queda registrado como evento del guardrail; un plan de más de 8 pasos se descarta entero y la respuesta pide como mucho 8 pasos a la vez. Después, un chequeo determinista, sin modelo, cambia por "Solo puedo ayudarte con este documento" una respuesta que no comparte palabras, números ni marcadores con el documento, leyendo su texto y sus citas, salvo que la petición nombre el documento y no pida nada ajeno a él. Esa respuesta cambiada cuenta para las 10, igual en la API y en el navegador. Una respuesta sobre el contenido trae además una o dos citas literales del documento, cada una con su página (`evidence` en `shared/tools.json`). La API busca cada cita en el texto enmascarado del documento, sin tener en cuenta espacios, mayúsculas, guiones blandos ni guiones de final de línea, y le pone la página donde está. Si una cita no está, o una pregunta sobre el contenido recibe una respuesta sin cita, la respuesta pasa a "No lo encuentro en el documento", sin bloquear, y el cambio queda como evento del guardrail (`quote_not_found` o `quote_missing`). Las preguntas que no necesitan el contenido siguen solo el chequeo de tema: cuántas páginas tiene, qué puede hacer la caja, una petición de acción y las respuestas fijas. La cita prueba que la frase está en el documento, no que la respuesta la lea bien. La web enseña cada cita debajo de la respuesta, en texto pequeño y gris, con "pág. N"; al pulsarla, lleva a esa página.

La caja no puede enviar un documento ni firmar con certificado por su cuenta (supervisión humana). Para enviar, abre esa ventana y pulsas tú. Para el certificado, abre el campo de contraseña o la ventana del certificado, y escribir tu contraseña y pulsar Intro o *Firmar* es tu confirmación; la IA nunca firma con certificado sola. Los límites siguen en 10 peticiones por persona y 500 por app al día; pasadas las 10, solo pasan preguntas, hasta 20 más.

### Borrar mis datos

*Olvidar* en *Tus datos* borra de este navegador tus seis datos, el certificado guardado, los envíos guardados y tu clave propia de Anthropic, y llama a `DELETE /api/me`, que borra del servidor los documentos que enviaste y las firmas por móvil que pediste. También borra los archivos guardados en este navegador y su estado (lo añadido, la etapa y la firma). Como no hay cuentas, el servidor encuentra lo tuyo con un id anónimo guardado en este navegador; *Olvidar* lo conserva, porque también cuenta los límites diarios. Las trazas de la caja no llevan ese id, así que nada las une a ti y *Olvidar* no las borra; Langfuse las borra a los 30 días. *Olvidar* aparece en cuanto hay algo guardado, también con solo archivos, envíos o tu clave propia, y pregunta antes en la misma ventana: «¿Borrar tus datos, archivos y envíos de este navegador y del servidor?», con *Cancelar* y *Borrar*. Tras *Olvidar*, el mismo archivo se vuelve a abrir a la primera.

### AI Act y RGPD

- **AI Act:** riesgo limitado. Clipito Lite no toma ninguna de las decisiones del Anexo III (empleo, crédito, educación, servicios públicos), así que su obligación es el aviso de transparencia del art. 50. Anthropic, como proveedor del modelo, carga con las obligaciones de IA de uso general.
- **RGPD:** contrato (art. 6.1.b) para la caja de peticiones y el envío, e interés legítimo (art. 6.1.f) para las trazas enmascaradas, los registros de errores y el recuento diario de peticiones. Anthropic está en EE. UU., con las cláusulas contractuales tipo de su DPA. Langfuse, Render (API y base de datos) y Sentry guardan los datos en la UE; sus contratos siguen `[pendiente]`. DigiCert recibe solo huellas SHA-256, para sellar en el tiempo las firmas con certificado y los documentos firmados por enlace; su contrato y su ubicación siguen `[pendiente]`. Netlify aloja la web como encargado y recibe la IP y el navegador de cada visita, por interés legítimo (art. 6.1.f); su contrato, su ubicación y el plazo de sus registros siguen `[pendiente]`.

## Dónde se guarda cada cosa

- **Tus datos, tu firma, tus iniciales y tu sello:** solo en este navegador. *Olvidar* en *Tus datos* los borra.
- **Tus archivos y su estado (lo añadido, la etapa y la firma), y el PDF firmado con certificado:** solo en este navegador (IndexedDB), para que Archivos los siga mostrando cuando vuelves. *Olvidar* en *Tus datos* los borra.
- **Documentos que no son PDF ni fotos:** se suben una vez para convertirlos, no se guardan y se borran en cuanto vuelve el PDF.
- **Archivos enviados:** se suben solo al enviar a firmar o al firmar con el móvil, y se guardan cifrados en la Postgres de Render en Fráncfort, con el nombre de quien firma, el tuyo si está en *Tus datos*, los huecos y el motivo si lo rechaza. Se borran 7 días después de la respuesta (firmado o rechazado), o 30 días después del envío si nadie responde. Una firma por móvil se borra cuando la recoge tu ordenador, o a los 15 minutos. La API borra lo vencido al arrancar, en cada uso y, como mucho una vez por hora, tras la llamada del monitor a `/healthz`. Este navegador guarda los enlaces y el estado de lo que enviaste (localStorage) hasta *Olvidar* o hasta que quitas el archivo.
- **Peticiones de la caja:** el texto enmascarado (sin los identificadores, direcciones y nombres que detecta la API; las cláusulas y los importes, tal cual) va a Anthropic (EE. UU., con cláusulas contractuales tipo) y su traza a Langfuse (UE), sin el id anónimo del navegador; Langfuse la borra a los 30 días.
- **Id anónimo y contador diario:** en este navegador (localStorage), solo para el límite diario y para *Olvidar*.
- **Recuento diario de peticiones y envíos:** la API cuenta las peticiones de la caja, los envíos a firmar, las conversiones y los sellos por id anónimo y por dirección IP, nunca en las trazas. En producción los recuentos viven en la Postgres de Render en Fráncfort, que solo guarda un HMAC del id y de la IP con una clave derivada de `SIGN_STORE_KEY`, y los de cada día se borran al empezar el día siguiente (UTC). Sin base de datos (en local) viven en memoria. Los envíos tienen un tope de 20 al día por id y 20 por IP, contados también los códigos QR de la pestaña *Móvil* (`SIGN_LIMIT_PER_CLIENT`).
- **Certificado y contraseña:** nunca salen del navegador. El certificado se guarda solo en este navegador (IndexedDB) tras la primera firma, hasta que *Olvidar* en *Tus datos* lo borra; la contraseña no se guarda nunca.
- **Valor legal:** la firma con el dedo desde un enlace es una firma electrónica simple. El registro de firma la respalda, y la app no promete más.

Las páginas de privacidad (`/privacidad`) y de cookies (`/cookies`) cuentan todo esto a la persona.

## Decisiones

- **Los seis datos se guardan igual.** Nombre, DNI/NIE, domicilio, correo, teléfono e IBAN se guardan solo en este navegador, así que *Rellenar por mí* funciona siempre. *Tus datos* los muestra y permite olvidarlos tras confirmarlo.
- **La caja de peticiones nunca envía tus datos guardados.** Antes de mandar tu petición y el texto del documento a `/api/ask`, tus datos guardados se cambian por marcadores, aunque cambien las mayúsculas, las tildes o los saltos de línea, y se vuelven a poner en la respuesta.
- **Una API pequeña en vez de Netlify Functions.** El módulo 8 pide `docker compose up`, un modelo local, `/metrics` y una evaluación en Python. FastAPI en un contenedor lo cubre todo, y Netlify sigue sirviendo la app web estática.
- **El filtro corre en reglas y en un modelo local.** Es una comprobación de sí o no, así que para los casos dudosos basta un modelo pequeño. No cuesta nada por petición, y las peticiones bloqueadas nunca llegan a Anthropic. El alojamiento gratis de producción no tiene sitio para el modelo, así que allí solo corren las reglas.
- **Firma digital: función 6.** Se hace la última porque ninguna otra depende de ella. El certificado nunca sale del navegador y se queda en él tras el primer uso; la contraseña no se guarda nunca.

## Pantallas

1. **Archivos:** zona para soltar y tus archivos.
2. **Documento:** barra superior (Archivos, Enviar, Descargar, botón principal), miniaturas, PDF, y la caja de peticiones con el + al lado. Sin pestañas.
3. **Firmante (móvil):** documento, recuadro de firma, Listo.

Interfaz de Clipito simplificada y en oscuro, con movimiento sutil que se desactiva si el dispositivo tiene activado reducir movimiento.

## Fuera de alcance

Cuentas, chip del DNIe, códigos SMS, sellos de tiempo cualificados, pagos, plantillas y CSV.

## Tecnología

- **App web:** sale de `prototype.html`: sus pantallas, estilos, textos e interacciones pasan a la app, con PDF reales en lugar del documento de ejemplo. Vite y JS sin framework, pdf.js, pdf-lib, node-forge con @signpdf, Tesseract.js para leer escaneos y fotos, y las APIs de IA que trae Chrome (Summarizer, Prompt, Translator, Language Detector) donde el navegador las tiene. Los datos van en localStorage y los archivos en IndexedDB. Las páginas se dibujan al hacer scroll, para que los PDF largos abran rápido. Una web estática en Netlify.
- **API:** Python y FastAPI en Docker, en el plan gratis de Render (Fráncfort). Sirve `/api/ask` (Haiku con herramientas con la clave de la autora en la demo, o el modelo local gratis sin clave, detrás de los tres guardrails), `/api/feedback` (el 👍 o 👎 de una respuesta, como puntuación de Langfuse), `/api/guard` (Ollama), `/api/sign-requests` (la Postgres gratis de Render en Fráncfort, declarada en el Blueprint `render.yaml` con su clave de cifrado, porque el disco gratis de Render se borra cuando se duerme), `/api/convert`, `/api/timestamp` (el sello de tiempo RFC 3161 de una firma con certificado, de la autoridad pública y gratuita de DigiCert, que también sella el registro de firma de un envío sin pasar por esta ruta), `DELETE /api/me`, `/healthz`, `/healthz/details` (estado de la base, el conversor y la IA, sin secretos) y `/metrics`. Guarda los límites diarios y el gasto del mes de la IA en la misma Postgres, así que siguen tras reiniciar. Usa el SDK de Langfuse para las trazas, Presidio para los datos personales y Sentry para los errores.
- **Conversor:** `/api/convert` manda los documentos a Gotenberg (LibreOffice en un contenedor) y devuelve el PDF sin guardar nada. En producción Gotenberg es un servicio web gratis de Render (Fráncfort) en el Blueprint y el workspace de la API, con autenticación básica, que se duerme cuando nadie convierte; la primera conversión tras una pausa espera hasta un minuto a que despierte. Archivos de hasta 20 MB, y 20 conversiones al día por persona y 20 por IP; `CONVERT_LIMIT_PER_IP` sube el límite por IP, por ejemplo para una clase en la misma wifi.
- **En local:** `docker compose up` arranca la app web, la API, Ollama y Gotenberg. Langfuse es Langfuse Cloud (región UE). Ollama solo corre aquí, y la evaluación y la demo usan este montaje.

## Costes

La app es gratis para los usuarios al lanzarla. Precios consultados en diciembre de 2026. Hay que confirmarlos en la página oficial de precios de cada servicio antes de presentar.

| Herramienta | Plan gratis | Lo que pagamos |
|---|---|---|
| pdf.js, pdf-lib, node-forge, @signpdf | Código abierto | 0 $ |
| Tesseract.js (OCR) | Código abierto, en el navegador | 0 $ |
| IA de Chrome (Summarizer, Prompt, Translator, Language Detector) | Gratis, en el dispositivo, Chrome en ordenador | 0 $, y ahorra peticiones a Haiku |
| Enlace para firmar (copiado) | Gratis, sin API | 0 $ |
| Netlify (app web estática) | 300 créditos al mes. Es un tope fijo: la web se pausa cuando se acaban | 0 $. El plan Personal cuesta 9 $/mes si se queda corto |
| Claude Haiku 5.5 | Sin plan gratis, saldo prepago | 0,10 $ por millón de tokens de entrada y 0,50 $ por millón de salida, así que menos de unos 0,001 $ por petición (ver Presupuesto de la API). 5 $ de saldo dan para al menos unas 5.000 peticiones |
| Render (API y conversor Gotenberg, Fráncfort) | Dos servicios web gratis en un workspace gratis que comparten sus 750 horas al mes: la API, despierta 22 horas al día, gasta como mucho unas 687 en un mes de 31 días y deja unas 63 al conversor. Cada uno se duerme tras 15 minutos sin tráfico. No dormir nunca pide una instancia de pago para la API: 7 $ al mes (512 MB y 0,5 CPU) en render.com/pricing, consultado el 15 de diciembre de 2026. Es una decisión de la autora | 0 $ |
| Render Postgres (archivos enviados y contadores, Fráncfort) | Gratis: 1 GB, una por workspace, sin copias de seguridad. Caduca 30 días después de crearse y se borra 14 días más tarde: creada el 15 de diciembre de 2026, caduca el 14 de enero de 2027 y se borra el 28 de enero de 2027. Una Action diaria abre una issue una semana antes. Sincronizar el Blueprint crea otra, y los envíos pendientes se pierden; el plan de pago más barato cuesta 6 $ al mes (consultado el 15 de diciembre de 2026) | 0 $ |
| Ollama con `qwen2.5:1.5b` | Código abierto | 0 $ por petición; el filtro y, sin clave, la caja de peticiones |
| Langfuse Cloud (UE) | Hobby: 50.000 unidades al mes, 30 días de datos | 0 $ |
| Sentry | Developer: 1 usuario, 5.000 errores al mes | 0 $ |
| Presidio | Código abierto (MIT) | 0 $ |
| Dominio | Ya tenemos clipito.app. La app va en `lite.clipito.app` | 0 $ |

**Para lanzar:** 10 $ de saldo de la API. Nada más.

**Créditos de Netlify:**
- Lo que gasta créditos: publicar en producción cuesta 15, 1 GB de tráfico cuesta 20, 10.000 peticiones cuestan 2 y 1 GB-hora de funciones cuesta 10.
- Así que 300 créditos son unas 20 publicaciones o 15 GB de tráfico.
- Durante los 7 días, usar las vistas previas de despliegue, que son gratis, y publicar en producción pocas veces.

**Presupuesto de la API: 10 $ como máximo.**
- Comprar 10 $ de saldo de Anthropic una sola vez y desactivar la recarga automática. Cuando se acaba, la API se para, así que nunca podemos pagar más.
- La API lleva además su propio contador del gasto del mes con la clave del servidor, con el tope de `ASK_MONTHLY_BUDGET_USD` (10 $ por defecto). El contador vive en la Postgres y sigue tras reiniciar (en memoria sin base de datos), y el tope real sigue siendo el saldo de Anthropic. Con el presupuesto agotado, la caja dice "La IA de la demo está en pausa" y ofrece usar tu clave propia, cuyas peticiones no cuentan (`docs/operations.md`).
- Una petición típica cuesta menos de unos 0,001 $: la web envía cada página con su número y la página actual, hasta 48.000 caracteres (la actual y después las más cercanas), y la API manda al modelo como mucho 12.000 caracteres (unos 3.000 tokens); también acepta el texto entero en un campo, como lo mandaba la web antes de #129. Compacta los espacios, las líneas vacías y las cabeceras repetidas, y limita la respuesta a 1.024 tokens. El estado del envío va en su propio campo, `note`, detrás del documento. 10 $ dan para unas 10.000 peticiones con ese coste. La parte fija del prompt (herramientas y prompt del sistema) se guarda en caché 5 minutos: una petición que lee la caché cuesta unos 0,0001 $, y la primera tras 5 minutos sin tráfico, que la escribe, unos 0,0004 $.
- Desde #123 el documento lleva su propio punto de caché detrás de las herramientas y el prompt del sistema: las peticiones siguientes sobre el mismo documento en menos de 5 minutos lo leen de caché a 0,01 $ por millón de tokens, junto con unos 180 tokens que la API añade delante del mensaje. Por debajo del mínimo de 512 tokens de Haiku, contado desde el principio del prompt, la petición va como antes. Una petición con `pages` manda la página actual y la primera (en caché) y, detrás, solo las páginas que coinciden con la petición (sin caché), hasta 4 páginas y 12.000 caracteres; traducir, resumir, «¿de qué trata?», los documentos pequeños y las preguntas sin coincidencias llevan todas las páginas. Sobre el código fusionado, en tres corridas finales, una llamada a Haiku cuesta de 0,000091 $ a 0,000130 $ (mediana 0,000092 $, un 27 % menos que los 0,000125 $ de `v5` antes, y por debajo de los 0,000112 $ de `v4`) y la media de todas las peticiones, de 0,000045 $ a 0,000064 $ (mediana 0,000045 $, desde 0,000061 $). La primera corrida de cada tanda escribe en caché cada documento nuevo y cuesta un 4 % más que antes. En una sesión con guion de cuatro preguntas sobre un alquiler de 10 páginas, el texto entero cuesta 0,00135 $ en vez de 0,00258 $, y con `pages`, 0,00103 $.
- Con el prompt `v5`, cada respuesta sobre el contenido trae sus citas, y una llamada a Haiku cuesta de un 10,8 % a un 12,3 % más que con `v4`: de 0,000124 $ a 0,000125 $ en los mismos 22 casos, y 0,000061 $ de media en todas las peticiones, en sus tres corridas finales (45, 44 y 45 de 45; mediana 45, peor 44, por lim-22 una vez). El prompt cacheado pasa de 2.953 a 3.399 tokens y la salida, de unos 90 a unos 107 tokens. Eso rompe la regla de abajo de que una versión nueva no suba el coste; `v5` la cambia por respuestas que la API puede comprobar, y sigue muy por debajo de 0,001 $ por petición. La latencia p95 va de 0,95 a 1,03 s.
- Medido con los 45 casos de evaluación, el prompt `v4`, la ruta de reglas y la caché del prompt ya escrita, en tres corridas finales sobre el código con enviar a firmar: Haiku resuelve 45 de 45 en cada una, y el 51,1 % de las peticiones no llama al modelo (11 van por la ruta de reglas, a 0 $, y 12 las para el filtro). El coste se da de dos formas. La media de todas las peticiones va de 0,000054 $ a 0,000055 $, de un 34 % a un 35 % menos que los 0,000083 $ de `v3`; en los 22 casos que llaman a Haiku con los dos prompts, una llamada cuesta 0,00011 $, de un 0,5 % a un 1,7 % menos que con `v3`. Una versión nueva del prompt no puede subir ninguna de las dos; la media de las peticiones que llaman a Haiku no es criterio, porque la ruta de reglas cambia qué casos llegan a Haiku. La latencia p95 va de 0,72 a 0,75 s. `v3` resolvía 39 de los 42 casos de entonces, con un p95 de 0,96 s.
- Esas cifras salen de corridas de evaluación. Bajo carga con Haiku de verdad y el prompt `v3` (prueba de carga, 2026-12-15, 5 usuarios durante 60 segundos), una petición costó 0,00011 $ y el p95 fue de 0,95 s. El tráfico real de la demo es pequeño: como mucho 45 de las 1993 peticiones con traza hasta el 2026-12-15; `docs/ai-usage.md` separa cada cifra por origen.
- **10 peticiones por persona al día**, contadas por navegador y por dirección IP en la API. La demo admite 300 por IP (`ASK_LIMIT_PER_IP` de `render.yaml`) para que quepa una clase en la misma wifi; 300 peticiones cuestan unos 0,03 $.
- **500 peticiones al día para toda la app**, como mucho unos 0,50 $ al día. Así 10 $ duran al menos 20 días aunque todos los días haya mucho uso.
- **20 preguntas más por persona al día** después de las 10 (`ASK_QUESTION_LIMIT`), dentro del límite de la app; las acciones siguen limitadas.
- Cuando se llega al límite, la caja de peticiones dice "Límite de hoy alcanzado"; cuando solo se acaban las acciones, dice que las preguntas siguen funcionando. Todo lo demás sigue funcionando, porque ese límite solo cuenta las peticiones de la caja.
- Los PDF enviados se borran 7 días después de firmarse o rechazarse, o 30 días después del envío si nadie responde.

## Riesgos

| Riesgo | Cómo se reduce |
|---|---|
| La firma dibujada desde un enlace tiene menos peso legal | Llamarla firma electrónica simple, añadir un registro de firma y ofrecer firma digital |
| Un documento convertido se ve un poco distinto del original (fuentes, espacios) | Se ve el PDF convertido antes de firmar, así que firmas lo que ves; el conversor usa las fuentes que trae la imagen de Gotenberg, sin añadir ninguna |
| Convertir obliga a subir el archivo | Solo documentos que no son PDF, nunca se guardan, se borran al momento, y se dice en *Dónde se guarda cada cosa* |
| La API y el conversor comparten las 750 horas gratis de un workspace de Render; si se acaban, Render suspende los dos hasta el mes siguiente | El monitor deja dormir la API de 03:00 a 04:59 UTC, así que gasta como mucho unas 687 horas en un mes de 31 días y deja unas 63 al conversor, que se duerme sin uso. El día 1 de cada mes el monitor escribe las cuentas de horas del mes; si las *Free instance hours* pasan de 600 antes del día 25, la ventana se acorta hasta fin de mes |
| Seguridad del certificado | Nunca se sube; se guarda solo en este navegador y la contraseña no se guarda nunca |
| La IA se equivoca | Deshacer en cada acción (también Cmd/Ctrl+Z) y el archivo original nunca se sobrescribe |
| Encontrar huecos y sitios de firma en PDF planos | Primero los campos de formulario, después las etiquetas del texto. Si no encuentra nada, clic y escribir o colocar con +. Probar con formularios reales |
| El OCR lee mal una foto borrosa | Lo leído se ve en los huecos para revisarlo y cambiarlo; avisa cuando una foto está demasiado borrosa |
| La IA de Chrome no está en todos los navegadores ni dispositivos | Se usa solo cuando está; en los demás responde Haiku |
| RGPD | Guardar solo lo que se envía a firmar (el documento, los nombres, los huecos, el motivo, la firma del móvil y el sello de tiempo), cifrado, en la UE; borrarlo a los 30 días del envío si nadie responde, o 7 días después de la respuesta, así que como mucho unos 37 días |
| Abuso de la API | 10 peticiones por persona, 300 por IP y 500 para toda la app al día, 10 $ de saldo prepago sin recarga automática y un tope de 10 $ al mes en la API (`ASK_MONTHLY_BUDGET_USD`) |
| Se acaban los créditos gratis de Netlify y la web se pausa | Publicar poco en producción, revisar el uso cada semana y pasar al plan Personal (9 $) si hace falta |
| Un PDF esconde instrucciones para la IA (inyección de prompt) | El texto del documento va como datos, el filtro local revisa la petición, Haiku solo puede llamar a herramientas de la app y cada llamada se valida. Enviar y firmar con certificado siempre necesitan que pulses tú |
| El modelo local va lento, se cae o no está en el alojamiento gratis | Primero deciden las reglas; una petición dudosa espera como mucho 2 segundos al modelo local y, si no, sigue a Haiku y a la validación de la salida. Producción no tiene modelo local, así que las dudosas siempre siguen; Ollama corre solo en `docker compose` |
| La API gratis de Render se duerme tras 15 minutos | Un monitor en GitHub Actions llama a `/healthz` cada 5 minutos salvo de 03:00 a 04:59 UTC, lo que la mantiene despierta 22 horas al día, y abre una issue si sigue caída. La web despierta la API en segundo plano al abrir una página. La API arranca sin cargar Presidio, spaCy ni los SDK de IA y los carga en segundo plano, así que `/healthz` responde en unos 17 segundos en vez de unos 50 en una instancia del tamaño gratis. Estar despierta 24/7 pide una instancia de pago (7 $ al mes, consultado el 15 de diciembre de 2026), y es una decisión de la autora |
| Las trazas de Langfuse guardan datos personales | Solo se envía texto enmascarado, las trazas no llevan el id del navegador y Langfuse las borra a los 30 días |
| La competencia copia la idea | Nuestro foco en España y el flujo de un solo botón |
| 7 días es muy justo | Hacer la app web a partir del prototipo, construir en paralelo en tres tandas las partes independientes y ceñirse a las listas de Hacer, para tener una demo que funcione después de cada tanda. La demo de clase va antes de las funciones 4 y 6 (ver [docs/build-plan.md](docs/build-plan.md)) |

## Medidas de éxito

- Rellenar y firmar en menos de 60 segundos.
- La caja de peticiones resuelve bien los 45 casos de la evaluación, también los 6 de varios pasos y las 7 preguntas con su cita comprobada (con `v5`, 45, 44 y 45 de 45 en las tres corridas finales; mediana 45, peor 44). Con la regla del certificado de #121, `v5` sacó 44, 44, 45 y 44 de 45 (mediana y peor, 44; fallaron nor-40 sin su cita, antes de mover la regla junto a `ask_user`, y lim-22), así que no se cumple el 45 de 45 que pedía #121; ver la model card. Con la caché del documento de #123 encima, las tres corridas finales sacaron 43, 44 y 43 (mediana y peor, 43; lim-22 en las tres, nor-40 sin su cita una vez y nor-41 bloqueado una vez por el chequeo de tema de la salida). #129 quitó de `v5` la frase del certificado y hace que el chequeo de tema de la salida lea las citas de la respuesta: sus tres corridas finales sacan 45, 44 y 45 (mediana 45, peor 44, por lim-22 una vez), y una llamada a Haiku cuesta 0,000096 $ en la corrida mediana. En una sesión de cuatro preguntas sobre un alquiler de 10 páginas, mandar páginas desde la web cuesta 0,00103 $ en vez de 0,00136 $ con el texto entero (un 25 % menos).
- El conjunto de evaluación saca al menos 41 de sus 45 casos, se superan los 14 adversariales y una versión nueva del prompt nunca resuelve menos de los casos que comparte con la anterior (mismo id y misma respuesta esperada).
- Langfuse muestra un p95 de latencia por debajo de 5 segundos y menos de 0,001 $ por petición.
- Todo funciona en Chrome y Safari, y la firma funciona en el móvil. Las pruebas de punta a punta corren en Chromium, Firefox, WebKit, un móvil Android y un iPhone; el iPhone corre la firma en el móvil, rellenar la foto de un formulario en papel y una prueba cronometrada de abrir, rellenar y firmar, que tiene que tardar menos de 60 segundos.
