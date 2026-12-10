# Clipito Lite: PRD

Una app web que rellena, firma y envía PDF en un solo flujo. Proyecto final de clase, hecho en 7 días.

Prototipo: https://claude.ai/artifact/DGozPrPRKAMXXNaRfy65Hb
Versión en inglés: [PRD.md](PRD.md)

## Resumen

- **Qué es:** una app web gratis y de código abierto que rellena, firma y envía PDF en un solo flujo. Sueltas un PDF y un botón hace el siguiente paso: Rellenar → Firmar → Enviar → Descargar.
- **Para quién:** cualquier persona en España con papeleo en PDF, tanto quien hace sus propios trámites como autónomos que envían contratos a sus clientes.
- **Qué la hace distinta:** no hay cuadrícula de herramientas. La otra persona firma desde un enlace en el móvil, sin cuenta. La firma con certificado de la FNMT funciona sin AutoFirma. Los archivos se quedan en el navegador.
- **Funciones, en orden de desarrollo:** abrir y editar páginas, firmar y añadir cosas, rellenar y editar texto, enviar a firmar con un enlace, pedir con tus palabras y, si da tiempo, firma digital.
- **Coste:** gratis para el usuario. El único gasto es un tope de 10 $ para la caja de peticiones con IA, y funciona en el plan gratuito de Netlify en lite.clipito.app.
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
6. Los archivos se quedan en el navegador. Solo va a un servidor el archivo que envías a firmar.
7. De código abierto (MIT), así que cualquiera puede ver cómo se tratan los archivos y las firmas.

## Funciones (en orden de desarrollo)

Se desarrollan en este orden para tener una demo que funcione después de cada una. **Hacer** es lo que esta versión tiene que hacer. **Después** está en el prototipo, pero espera a que esté hecha la lista de Hacer.

1. **Abrir, editar páginas, descargar.**
   - **Hacer:** abrir un PDF, reordenar, girar y borrar páginas, añadir un PDF, y descargar como PDF o solo esta página. El original nunca se sobrescribe.
   - **Después:** elegir varias páginas a la vez, PDF más pequeño, PDF bloqueado, zoom y atajos de teclado.
2. **Firmar y añadir.**
   - **Hacer:** *Firmar por mí* busca los sitios de firma (campos de firma, o "Fdo." y "Firma" en el texto), muestra una vista previa y firma al pulsar. Si no encuentra ninguno, colocas la firma con **+**. El botón **+** añade una firma, iniciales, un sello de empresa (nombre, CIF y ciudad), texto, una fecha o una marca. Lo añadido se puede mover y quitar.
   - **Después:** subir una imagen o la imagen del sello, duplicar lo añadido.
3. **Rellenar y editar.**
   - **Hacer:** *Rellenar por mí* rellena los campos de formulario y, en PDF planos, los huecos junto a etiquetas como "Nombre", "DNI/NIE" o "Domicilio".
     - **La primera vez:** pide solo lo que necesita ese PDF, por ejemplo "Este documento pide 4 datos", y lo guarda en este navegador.
     - **Las siguientes veces:** rellena al momento y solo pregunta lo que aún no tiene.
     - **Si falta un dato,** el botón principal dice "Faltan 2 datos" y te lleva al hueco.
     - **Si no encuentra un hueco,** haces clic y escribes. También se puede hacer clic en cualquier texto para editarlo. Escribir en el documento solo cambia ese documento.
     - **Tus datos** (en la flecha) sirve para cambiarlos u olvidarlos.
   - **Después:** datos además de nombre, DNI/NIE, domicilio y correo (IBAN, teléfono).
4. **Enviar a firmar con un enlace.**
   - **Hacer:** Enviar abre WhatsApp o copia un enlace. El firmante lo abre en el móvil y firma con el dedo, sin cuenta, o lo rechaza con un motivo. Tu copia muestra "Esperando a…" y después su firma. Descargar añade el registro de firma (quién firmó, cuándo y la huella del documento). Archivos muestra el estado de cada documento. Si cambias el documento después de que firme, avisa de que no ha visto el cambio.
   - **También aquí:** *Firmar con el móvil*. Escaneas un código QR, dibujas con el dedo y la firma aparece en el ordenador. Usa el mismo servicio de enlaces.
   - **Después:** recordatorios y mensaje de WhatsApp editable.
5. **Caja de peticiones.**
   - **Hacer:** "Di lo que necesitas", resuelto con Claude Haiku 5.5. Edita páginas, añade texto o una fecha, rellena, firma, envía y responde preguntas cortas sobre el documento. Todo se puede deshacer. Limitada a 10 peticiones por persona al día.
   - **Después:** buscar y cambiar texto, iniciales en todas las páginas.
6. **Firma digital (si da tiempo).**
   - **Hacer si da tiempo:** un certificado .p12/.pfx firma en el navegador (PAdES) con un sello visible. No se sube nada. Cualquier cambio posterior avisa de que la firma deja de ser válida.

Cada función está terminada cuando funciona de principio a fin con PDF españoles reales.

## Dónde se guarda cada cosa

- **Tus datos, tu firma y tu sello:** solo en este navegador.
- **Tus archivos y su estado:** solo en este navegador (IndexedDB), para que Archivos los siga mostrando cuando vuelves.
- **Archivos enviados:** se suben solo al enviar a firmar o al firmar con el móvil, se guardan en la UE y se borran 30 días después de la firma.
- **Certificados y contraseñas:** nunca salen del navegador.
- **Valor legal:** la firma con el dedo desde un enlace es una firma electrónica simple. El registro de firma la respalda, y la app no promete más.

## Decisiones

- **Autorrelleno de DNI/NIE: se mantiene.** Es el primer problema que resuelve la app, y los datos se quedan solo en este navegador.
- **La caja de peticiones nunca envía tus datos guardados.** Antes de mandar el texto de la página a `/api/ask`, tu nombre, DNI/NIE, domicilio y correo se cambian por marcadores, y se vuelven a poner en la respuesta.
- **IBAN: después.** Es el dato más sensible y pocos formularios lo piden. Mientras tanto, haces clic en el hueco y lo escribes, y no se guarda.
- **Firma digital: si da tiempo.** Se hace la última y solo si las funciones 1–5 funcionan. El certificado nunca sale del navegador.

## Pantallas

1. **Archivos:** zona para soltar y tus archivos.
2. **Documento:** barra superior (Archivos, Enviar, Descargar, botón principal), miniaturas, PDF, y la caja de peticiones con el + al lado. Sin pestañas.
3. **Firmante (móvil):** documento, recuadro de firma, Listo.

Interfaz de Clipito simplificada y en oscuro, con movimiento sutil que se desactiva si el dispositivo tiene activado reducir movimiento.

## Fuera de alcance

Cuentas, chip del DNIe, códigos SMS, sellos de tiempo cualificados, pagos, plantillas y CSV.

## Tecnología

Vite y JS sin framework, pdf.js, pdf-lib, y node-forge con @signpdf. Netlify Functions ejecuta `/api/ask` (Haiku) y `/api/sign-requests` (Netlify Blobs). Los datos van en localStorage y los archivos en IndexedDB.

## Costes

La app es gratis para los usuarios al lanzarla. Precios consultados en diciembre de 2026. Hay que confirmarlos en la página oficial de precios de cada servicio antes de presentar.

| Herramienta | Plan gratis | Lo que pagamos |
|---|---|---|
| pdf.js, pdf-lib, node-forge, @signpdf | Código abierto | 0 $ |
| Enlace de WhatsApp (`wa.me`) | Gratis, sin API | 0 $ |
| Netlify (alojamiento, funciones, Blobs) | 300 créditos al mes. Es un tope fijo: la web se pausa cuando se acaban | 0 $. El plan Personal cuesta 9 $/mes si se queda corto |
| Claude Haiku 5.5 | Sin plan gratis, saldo prepago | 0,10 $ por millón de tokens de entrada y 0,50 $ por millón de salida, así que unos 0,0005 $ por petición. 5 $ de saldo dan para unas 10.000 peticiones |
| Dominio | Ya tenemos clipito.app. La app va en `lite.clipito.app` | 0 $ |

**Para lanzar:** 10 $ de saldo de la API. Nada más.

**Créditos de Netlify:**
- Lo que gasta créditos: publicar en producción cuesta 15, 1 GB de tráfico cuesta 20, 10.000 peticiones cuestan 2 y 1 GB-hora de funciones cuesta 10.
- Así que 300 créditos son unas 20 publicaciones o 15 GB de tráfico.
- Durante los 7 días, usar las vistas previas de despliegue, que son gratis, y publicar en producción pocas veces.

**Presupuesto de la API: 10 $ como máximo.**
- Comprar 10 $ de saldo de Anthropic una sola vez y desactivar la recarga automática. Cuando se acaba, la API se para, así que nunca podemos pagar más.
- Cada petición cuesta unos 0,0005 $: hasta unos 3.000 tokens de entrada (solo el texto de la página actual) y 300 de salida. 10 $ dan para unas 20.000 peticiones.
- **10 peticiones por persona al día**, contadas por navegador y por dirección IP en la función `/api/ask`.
- **500 peticiones al día para toda la app**, unos 0,25 $ al día. Así 10 $ duran al menos 40 días aunque un día haya mucho uso.
- Cuando se llega al límite, la caja de peticiones dice "Límite de hoy alcanzado". Todo lo demás sigue funcionando, porque solo la caja de peticiones usa la API.
- Los PDF enviados se borran 30 días después de firmarse.

## Riesgos

| Riesgo | Cómo se reduce |
|---|---|
| La firma dibujada desde un enlace tiene menos peso legal | Llamarla firma electrónica simple, añadir un registro de firma y ofrecer firma digital |
| Seguridad del certificado | Nunca se sube ni se guarda |
| La IA se equivoca | Deshacer en cada acción (también Cmd/Ctrl+Z) y el archivo original nunca se sobrescribe |
| Encontrar huecos y sitios de firma en PDF planos | Primero los campos de formulario, después las etiquetas del texto. Si no encuentra nada, clic y escribir o colocar con +. Probar con formularios reales |
| RGPD | Guardar solo los PDF enviados, en la UE, y borrarlos a los 30 días |
| Abuso de la API | 10 peticiones por persona y 500 para toda la app al día, y 10 $ de saldo prepago sin recarga automática |
| Se acaban los créditos gratis de Netlify y la web se pausa | Publicar poco en producción, revisar el uso cada semana y pasar al plan Personal (9 $) si hace falta |
| La competencia copia la idea | Nuestro foco en España y el flujo de un solo botón |
| 7 días es muy justo | Desarrollar en el orden de arriba y solo las listas de Hacer. La firma digital es opcional; si vamos tarde, se enseña con el prototipo |

## Medidas de éxito

- Rellenar y firmar en menos de 60 segundos.
- La caja de peticiones resuelve bien 8 de cada 10 peticiones de prueba.
- Todo funciona en Chrome y Safari, y la firma funciona en el móvil.
