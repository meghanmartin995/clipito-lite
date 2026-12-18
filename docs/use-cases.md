# Casos de uso principales

Cada caso parte de la pantalla Archivos del [prototipo](../prototype.html). Situaciones reales y casos límite: [escenarios.md](escenarios.md). 30 flujos según lo que necesita la gente: [flujos.md](flujos.md). "Resultado" es lo que la persona tiene que ver para dar el caso por bueno. La interfaz está en español; con `?lang=en` en el enlace se ve en inglés.

| # | Caso | Pasos | Resultado |
|---|---|---|---|
| 1 | Abrir un documento | Pulsa el contrato en "Tus archivos" o suelta un PDF | Se abre con miniaturas a la izquierda y una sola acción sugerida |
| 2 | Rellenar mis datos | Rellenar por mí → escribe solo lo que pide el documento → Rellenar | Los huecos se rellenan; antes de poner la fecha, el chat pregunta «¿Pongo la fecha de hoy?». Si falta algo, el botón dice "Faltan N datos" y lleva al hueco, y *Firmar por mí* sigue a su lado. Lo escrito en el documento se respeta |
| 3 | Firmar yo | Firmar por mí → dibuja (con el ratón en el ordenador), escribe o firma con el móvil | La firma va a tu línea; el resto del documento no cambia |
| 4 | Enviar a firmar y recibir firmado | Enviar → Para que firme (o Solo enviar, para mandar una copia que solo se lee) → escribe quién firma → Copiar enlace → lo pegas en WhatsApp o correo → el cliente abre el enlace en el móvil o en el ordenador, rellena sus huecos y firma con el dedo o con el ratón → vuelves | Tu copia muestra "Esperando a Juan" y después su firma y la página del registro de firma; puedes descargar el PDF firmado |
| 5 | Firmar con certificado | Firmar por mí → Certificado (o suelta tu .p12 en el documento) → contraseña → Firmar | Aparece "Firmado digitalmente por…" en tu línea; en Descargar, *Firma digital* ya viene marcada, y Enviar solo deja *Solo enviar* |
| 6 | Arreglar páginas | Borra, gira o elige varias páginas (⇧/⌘ clic), añade un PDF, descarga las páginas elegidas | Las miniaturas y el documento cambian a la vez; Descargar ofrece Todas, Esta página y Seleccionadas |
| 7 | Añadir cosas | + → Fecha, Texto, Marca, Sello de empresa → clic donde van → mueve, duplica (⌘D) o quita; edita una frase | Cada cosa queda donde haces clic, se mueve, se quita y se deshace |
| 8 | Pedir con palabras | "quita las páginas 2 y 3", "añade la fecha de hoy", "cambia X por Y", "¿de qué va esto?" | Las acciones se hacen con Deshacer; la pregunta tiene respuesta; tras 50 peticiones (el límite de la demo) avisa del límite |
| 9 | Cambiar de idea | Deshaz con Deshacer o Cmd/Ctrl+Z; clic en tu firma para cambiarla | Nada se pierde |
| 10 | En el móvil | Casos 2 y 4 en un móvil | Todo cabe; las ventanas salen desde abajo; se envía y se firma con el dedo |
| 11 | El cliente no firma | Juan pulsa No firmar y escribe el motivo | Ves "Juan no va a firmar: «motivo»" y puedes enviarlo de nuevo |
| 12 | Primera vez, sin datos | Abre un PDF sin nada guardado | Los campos están vacíos con ejemplos en gris; nada se inventa (ni datos, ni firma, ni sello, ni teléfono) |
