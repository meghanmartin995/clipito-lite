# System card: Clipito Lite

## De punta a punta

```mermaid
flowchart LR
  P[Persona] -->|petición| W[App web<br>navegador]
  W -->|datos guardados<br>cambiados por marcadores| A[API FastAPI]
  A --> G1[Presidio y spaCy<br>enmascaran DNI, NIE, IBAN,<br>correo, teléfono, tarjeta,<br>matrícula, dirección y nombres]
  G1 --> G2[Filtro de tema e inyección<br>reglas primero; dudosas a Ollama<br>qwen2.5:1.5b solo en local;<br>sin respuesta en 2 s, siguen]
  G2 -->|bloqueada| W
  G2 -->|permitida| H{Planificador<br>con herramientas}
  H -->|sin clave| O[Ollama qwen2.5:1.5b]
  H -->|ANTHROPIC_API_KEY<br>del servidor| C[Claude Haiku 5.5]
  H -->|clave propia<br>en X-Api-Key| C
  O --> G3
  C --> G3[Validación de la salida<br>Pydantic + tools.json;<br>respuesta apoyada en el documento;<br>cada cita, en el documento]
  G3 -->|acciones válidas,<br>sin marcadores| W
  W -->|ejecuta cada paso y se ve;<br>cada paso se deshace por separado;<br>Deshacer todo quita la petición| P
  A -. traza .-> L[Langfuse Cloud UE]
  A -. errores .-> S[Sentry UE]
  A -. métricas .-> M["/metrics Prometheus"]
```

Rellenar, firmar, editar páginas y descargar pasan en el navegador. La caja de peticiones llama a la API; fuera de ella, llaman a la API enviar a firmar (*Enviar*, la pantalla de quien firma en `/firmar/` y la pestaña *Móvil*, con `/api/sign-requests`), convertir a PDF un documento que no lo es (`/api/convert`), el sello de tiempo de la firma con certificado (`/api/timestamp`, solo con la huella SHA-256 de la firma) y *Olvidar* en *Tus datos* (`DELETE /api/me`).

## Despliegue

| Pieza | Local | Producción |
|---|---|---|
| App web | `docker compose` (`web`) | Netlify, lite.clipito.app |
| API | `docker compose` (`api`) | Render, plan gratis, Fráncfort |
| Filtro de tema e inyección | Reglas; las dudosas van a Ollama en `docker compose` (`ollama`), y si no responde en 2 segundos, siguen | Solo reglas: el plan gratis no tiene memoria para Ollama, así que las dudosas siguen a Haiku y a la validación de la salida |
| Planificador | Ollama si `.env` no trae `ANTHROPIC_API_KEY`; Claude con ella o con la clave propia de la petición | Claude, con `ANTHROPIC_API_KEY` en Render o con la clave propia de la petición |
| Conversor | `docker compose` (`gotenberg`) | Gotenberg en Render (`clipito-lite-gotenberg`), en el mismo Blueprint y workspace que la API, plan gratis, Fráncfort, con autenticación básica; se duerme sin uso y el monitor no lo despierta |
| Envíos a firmar | En memoria de la API (sin `DATABASE_URL`) | Postgres de Netlify (sitio `clipito-lite-demo`, Fráncfort), cifrado |
| Trazas | Langfuse Cloud UE | Langfuse Cloud UE |

Salud: `/healthz`. Métricas: `/metrics` (peticiones, bloqueos por guardrail, latencia, tokens y coste).

Un monitor en GitHub Actions comprueba cada 5 minutos, salvo de 03:00 a 04:59 UTC, `/healthz` de la API, la landing y la app. Si una URL falla dos intentos seguidos, abre una issue `Caída` y la cierra cuando vuelve; la llamada mantiene despierta 22 horas al día la API del plan gratis de Render. De 03:10 a 04:59 UTC la API se duerme, la web la despierta al abrir una página y no hay avisos de caída. Los límites diarios y el gasto del mes viven en la Postgres de Netlify y siguen tras reiniciar la API. Alertas, despliegue y vuelta atrás: [operations.md](operations.md).

## Medidas de seguridad

| Medida | Contra qué |
|---|---|
| Marcadores en el navegador; Presidio, reglas de direcciones y el NER de spaCy en la API; la respuesta se restaura después de guardar la traza | Datos personales en Anthropic o en Langfuse |
| Filtro de tema e inyección antes de Haiku: inyección, juegos de rol y extracción de datos se comprueban antes que el tema, sin tildes, mayúsculas ni separadores | Uso fuera del documento, inyección de prompt reescrita, pedir el prompt, pedir datos de otras personas |
| El texto del PDF va como datos, separado de la petición | Inyección escondida en el documento |
| Validación con Pydantic de cada acción | Acciones inventadas, páginas que no existen, demasiados pasos |
| Chequeo determinista de cada respuesta | Respuestas ajenas al documento (cultura general, opinión) |
| Comprobación de cada cita en el texto del documento (`check_quotes` en `api/guards/output.py`); sin cita o con una cita que no está, «No lo encuentro en el documento» | Respuestas sobre el contenido que el documento no dice |
| Enviar siempre espera a que la persona pulse. Firmar con certificado desde la caja abre un campo de contraseña en el sitio de firma (o la ventana del certificado si no hay uno guardado) y solo firma cuando la persona escribe la contraseña y pulsa | Que la IA actúe por su cuenta |
| 50 peticiones por persona (el límite de esta demo; en un producto real, una suscripción como Clipito Plus o la clave propia) y 500 por app al día, 10 $ de saldo sin recarga; con clave propia, 100 por persona y por IP al día, aparte | Abuso y gasto |
| Cada paso se deshace por separado y *Deshacer todo* quita la petición entera | Errores de la IA |
| Cabeceras de seguridad en la web: CSP que solo admite los orígenes que carga, HSTS, `nosniff`, `Referrer-Policy` y `Permissions-Policy` | Scripts inyectados, carga de orígenes ajenos, meter la web en un marco, uso de cámara, micrófono o ubicación |

El detalle por riesgo está en `docs/security.md`.

## Qué no se mide todavía

- Calidad con personas usuarias reales.
- Alucinaciones: las respuestas tienen menos de 600 caracteres. Cada respuesta sobre el contenido trae una o dos citas literales con su página, y la API comprueba que cada cita está en el texto del documento (enmascarado y normalizado en espacios, mayúsculas y guiones); si una no está, o falta en una pregunta sobre el contenido, la respuesta pasa a «No lo encuentro en el documento». No se comprueba que la respuesta diga lo mismo que su cita. Las preguntas meta (cuántas páginas tiene, qué puede hacer la caja), las órdenes y las respuestas fijas van sin cita y solo pasan el chequeo de tema, que mira si comparten palabras, números o marcadores con el documento.
- Rendimiento con documentos largos o escaneados.
