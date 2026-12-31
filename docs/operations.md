# Operación

Cómo se vigila Clipito Lite en producción, cómo se conservan sus registros, qué alertas hay que crear y cómo se despliega, se vuelve atrás, se recupera desde cero y se atiende una caída. La web está en Netlify (sitio `clipito-lite-demo`, dominio `lite.clipito.app`) y la API en Render (`https://clipito-lite-api.onrender.com`), con el conversor Gotenberg (`clipito-lite-gotenberg`) y la base de los envíos (`clipito-lite-db`) en el mismo Blueprint y el mismo workspace de Render (ver «Desplegar»).

## Monitor

[`.github/workflows/monitor.yml`](../.github/workflows/monitor.yml) comprueba cada 5 minutos, salvo de 03:00 a 04:59 UTC, tres URL:

- `https://clipito-lite-api.onrender.com/healthz`: bien si responde 200 y el cuerpo trae `"status":"ok"`.
- `https://lite.clipito.app`: bien si responde 200 tras seguir las redirecciones.
- `https://lite.clipito.app/app/`: igual.

Cada intento espera hasta 60 segundos, lo que cubre el minuto que tarda Render en despertar. Si un intento falla (código distinto de 200, error de red, DNS o TLS), el monitor espera 20 segundos y lo repite. Una URL está caída solo si fallan los dos intentos. El job tiene un límite de 9 minutos y dos ejecuciones no se solapan.

La primera comprobación tras la noche, de 05:00 a 05:19 UTC por si GitHub la retrasa, despierta la API: cada intento a la API espera hasta 120 segundos y, si fallan los dos, la tabla dice «despertando» y no se abre la issue. La comprobación siguiente, 5 minutos después, decide si es una caída. Las ejecuciones a mano no tienen esta excepción.

Con alguna URL caída, el monitor abre una issue con el título `Caída` o comenta en la que ya está abierta, y después la ejecución termina en fallo. Cuando las tres URL vuelven a estar bien, comenta que el servicio ha vuelto, cierra la issue y la ejecución termina en verde. La issue y los comentarios llevan la URL, el código o el error, la hora y el enlace a la ejecución. El resumen de cada ejecución en Actions trae la tabla de URL, estado, código e intentos, y lo que ha hecho con la issue. La insignia «Monitor» bajo el título del README muestra el estado de la última ejecución en `main`.

Las ejecuciones programadas salen cada 5 minutos de 05:00 a 02:55 UTC (de 06:00 a 03:55 en Madrid en invierno y de 07:00 a 04:55 en verano). Render duerme un servicio gratis tras 15 minutos sin tráfico, y GitHub puede retrasar varios minutos una ejecución programada en horas de carga: con una llamada cada 5 minutos, un retraso de hasta 10 minutos no deja dormir la API. De 03:00 a 04:59 UTC no hay ejecuciones, para que las horas gratis den para todo el mes (ver «Horas gratis de Render»): la API se duerme hacia las 03:10 UTC, el primer acceso en esa ventana espera a que despierte (ver «Arranque en frío») y no hay avisos de caída. La web la despierta al abrirse (ver «Si falla la caja de peticiones»). Una caída en esa ventana abre la issue `Caída` en la comprobación de las 05:05 UTC. El lanzamiento a mano funciona a cualquier hora. El monitor solo usa el `GITHUB_TOKEN` del workflow, con permiso `issues: write`. El repositorio es público, así que los minutos de Actions no cuestan.

El día 1 de cada mes, a las 06:30 UTC, el monitor escribe en el resumen de la ejecución las cuentas de horas de ese mes (ver «Horas gratis de Render»). No lee nada de Render ni ningún secreto.

### Horas gratis de Render

Render da 750 horas gratis al mes por workspace. Las gastan los servicios web gratis mientras están despiertos, la API y el conversor; la Postgres no cuenta. Si se acaban, Render suspende todos los servicios gratis del workspace hasta el mes siguiente y el monitor lo ve como una caída. El 15 de diciembre de 2026 el panel de Render daba 3,72 horas gastadas en el mes.

| Concepto | Mes de 31 días |
|---|---|
| API despierta de 05:00 a 03:10 UTC (la última comprobación, a las 02:55, más los 15 minutos que tarda Render en dormirla): 22 h 10 min al día | 687 h |
| Quedan para el conversor, las visitas de noche y el margen | 63 h |
| Conversor: unos 16 minutos por conversión tras una pausa (1 de arranque y 15 despierto); las conversiones a menos de 15 minutos una de otra comparten ese rato | 63 h dan para unas 235 al mes, unas 7 al día |
| Comprobación de producción semanal (despierta el conversor) | Unas 1,1 h |

Un mes de 30 días deja 85 horas y febrero, 129. Cada visita entre las 03:10 y las 04:59 UTC despierta la API al menos 15 minutos; si alguien la usara cada noche durante toda la ventana, serían 57 horas más y el mes no llegaría. Con la API despierta 24 horas no hay margen: 744 horas en un mes de 31 días dejan 6 al conversor, unas 22 conversiones al mes.

Las horas gastadas se miran en Render, en **Workspace > Billing > Free instance hours**. Si antes del día 25 pasan de 600, se cambia el cron del monitor a `*/5 5-21 * * *` hasta fin de mes: la API queda despierta de 05:00 a 22:10 UTC, unas 532 horas en un mes de 31 días.

### API siempre despierta

Sin dormir nunca, ni de 03:00 a 04:59 UTC, la API necesita una instancia de pago. La más barata de [render.com/pricing](https://render.com/pricing) cuesta 7 $ al mes, con 512 MB y 0,5 CPU (la antigua Starter; la página la lista como «Less than 1 CPU», plan `0.5c-512mb`), consultado el 15 de diciembre de 2026. El workspace puede seguir en el plan Hobby, de 0 $. Según la [documentación de Render](https://render.com/docs/free), pasar un servicio a un plan de pago le quita los límites del plan gratis, entre ellos dormirse; sus horas dejan de contar en las 750 y el conversor se queda con todas. Pagarla o no es una decisión de la autora; el proyecto sigue en el plan gratis.

### Solo desde `main`

La programación y el lanzamiento a mano corren solo desde la rama por defecto (`main`). `staging` se fusionó en `main` el 15 de diciembre de 2026 a las 16:30 UTC, y desde entonces el monitor corre con la programación que tenga `main`. Los cambios de este monitor (cada 5 minutos, 22 horas al día), el aviso de caducidad de la base y la comprobación de producción corren cuando llegan a `main` con la fusión siguiente de `staging`; el aviso tiene que estar en `main` antes del 7 de enero de 2027. Antes del monitor nada mantenía despierta la API: el 15 de diciembre de 2026 a las 15:55 UTC, la primera llamada a `/healthz` tardó 47,4 segundos.

### Lanzarlo a mano

En GitHub, **Actions > Monitor > Run workflow**, sobre `main`. Sin entradas, comprueba las tres URL de siempre. Las entradas `api_url`, `web_url` y `app_url` sustituyen cada URL solo en esa ejecución; la programada usa siempre las de siempre.

Para probar la apertura y el cierre de la issue:

1. Lanzarlo con una URL rota, por ejemplo `api_url` = `https://clipito-lite-api.onrender.com/no-existe`. Tras los dos intentos, se abre la issue `Caída`.
2. Lanzarlo otra vez sin entradas. Las tres URL responden y la issue se comenta y se cierra.

Desde el terminal: `gh workflow run monitor.yml -f api_url=https://clipito-lite-api.onrender.com/no-existe` y, después, `gh workflow run monitor.yml`.

### Reactivarlo

GitHub desactiva los workflows programados de un repositorio público tras 60 días sin actividad en el repositorio. Para reactivarlo: **Actions > Monitor > Enable workflow**, o `gh workflow enable monitor.yml`. Después, lanzarlo una vez a mano para comprobar que corre. Lo mismo vale para `db-expiry.yml` y `prod-check.yml`.

## Arranque en frío

Render tarda en despertar un servicio gratis dormido; su documentación habla de un minuto. Casi todo ese tiempo era de la propia API: con 0,1 CPU, Python tardaba en importar Presidio, spaCy y los SDK de Anthropic y Langfuse antes de abrir el puerto. Ahora la API los importa la primera vez que hacen falta y, en producción (`RENDER` o `APP_ENV=production`), `api.main` lanza tras arrancar el `warm_up` de `api/ask` en un hilo, que los carga y construye el motor de Presidio. `/healthz`, la conversión, el sello y los envíos a firmar responden sin esperar a esa carga. La primera petición a la caja que llega mientras tanto espera a que termine, sin repetirla. En local y en los tests no hay precarga.

Medidas del 15 de diciembre de 2026:

| Medida (Docker con 0,1 CPU y 512 MB, como el plan gratis; tres arranques de cada) | Antes | Después |
|---|---|---|
| Primer 200 de `/healthz`, desde que arranca el contenedor | 49,1, 53,9 y 54,4 s | 16,4, 18,2 y 16,6 s |
| Primera petición a la caja enviada en cuanto responde `/healthz`: respuesta, desde que arranca el contenedor | 54,2, 58,8 y 59,6 s | 58,0, 59,1 y 54,8 s |
| Primera petición a la caja enviada con la carga ya hecha (30 s después de `/healthz` antes, 60 s después ahora) | 4,9 s | 0,2 s |
| Producción: primera llamada a `/healthz` con la API dormida | 47,4 s | Se mide tras desplegar |

La primera petición a la caja no tarda más que antes: la carga es la misma, solo cambia cuándo se hace. Si la persona tarda en escribir lo que tarda la carga, unos 40 segundos tras despertar, la caja responde sin esperarla. La medida de antes es del código anterior a #98: sin clave ni Ollama, su primera petición respondía 502 tras los guardrails; la de después pasa por la ruta de reglas y responde 200. Las dos enmascaran con Presidio y pasan el filtro de tema, que es lo que espera a la carga.

La web llama a `/healthz` en segundo plano al abrir la landing, las páginas legales y la app (ver «Si falla la caja de peticiones»), así que la API empieza a despertar mientras la persona lee o abre un documento. Para medirlo otra vez: `docker build -f api/Dockerfile -t clipito-api .`, `docker run --cpus 0.1 --memory 512m -e APP_ENV=production -p 8000:8000 clipito-api` y cronometrar hasta el primer 200 de `/healthz`.

## Contadores y límites

Los límites diarios (peticiones por persona, por IP y de la app, las preguntas de después, la clave propia, las conversiones, los sellos y los envíos a firmar) y el gasto del mes de la IA viven en la Postgres `clipito-lite-db`, en la tabla `usage_counters`, y siguen tras reiniciar o desplegar la API. Lo hace [`api/counters/`](../api/counters/):

- **Qué guarda:** números por ámbito, periodo (`AAAA-MM-DD` o `AAAA-MM`) y clave. La clave, el id anónimo o la IP, se guarda como HMAC-SHA256 con una clave que la API deriva de `SIGN_STORE_KEY` con HKDF, distinta de la que cifra los envíos; la base no tiene el id ni la IP en claro. El gasto del mes y si se agotó, el número de peticiones de la app y el de peticiones dudosas del filtro de tema se guardan con la clave `app`.
- **Cuánto tiempo:** los recuentos de un día se borran al empezar el siguiente (UTC), con el primer recuento del día nuevo o con la limpieza que `/healthz` lanza en segundo plano como mucho una vez cada seis horas, lo que llegue antes. Las filas del mes, sin datos personales, se quedan.
- **Comprobar y contar a la vez:** en una transacción con las filas bloqueadas (`SELECT … FOR UPDATE`), así que dos peticiones a la vez no pasan del límite.
- **Sin base:** sin `DATABASE_URL` o sin `SIGN_STORE_KEY` (local, Docker Compose y tests), los contadores viven en memoria y se ponen a cero al reiniciar, como antes. Con `DATABASE_URL` y sin clave, el log lo avisa.
- **Si la base falla:** la petición se atiende y cuenta en memoria. La API no vuelve a probar la base hasta pasado un minuto, para no esperar cada vez a que falle la conexión, y el log dice «Los contadores no llegan a la base: cuentan en memoria», sin datos de la petición. Mientras tanto los recuentos en memoria empiezan de cero; el límite de gasto del workspace de Anthropic sigue siendo el tope real.
- **Si cambia `SIGN_STORE_KEY`:** cambian las claves HMAC, así que los recuentos del día y el gasto del mes empiezan de cero.

`GET /healthz/details` dice si responde la base y dónde cuentan los contadores (ver «Comprobación de producción»).

## Filtro de tema en producción

Render no tiene Ollama, así que en producción el filtro de tema decide con reglas. Una petición que las reglas no deciden (dudosa) pasa al planificador: Haiku recibe el prompt, que le pide responder solo sobre el documento, y después el chequeo de salida cambia por el mensaje fijo una respuesta que no tiene que ver con el documento.

No se añade una comprobación con Haiku para las dudosas. Las cifras de [model-card.md](model-card.md) («Filtro de tema: reglas y Ollama frente a Haiku» y las corridas de `evals/`) dicen que no mejora la precisión:

- Como filtro, Haiku acierta 41 de 42 casos y bloquea una pregunta legítima («How long does it last and when does it start?»), con una latencia p95 de 0,607 s. El filtro de la API acierta 42 de 42 con 0,013 s.
- Con solo reglas, 1 de los 45 casos del dataset es dudoso, lim-22 («Arregla esto»), y tiene que pasar. En las corridas con solo reglas los adversariales salen bloqueados y ningún caso normal ni límite sale bloqueado.
- El coste no decide: unos 0,00005 $ por petición dudosa, unos 0,05 $ cada 1.000. Lo que costaría es más latencia en cada petición dudosa y un bloqueo de más ya medido.

Cada petición dudosa queda contada: la métrica `ask_topic_doubtful_total` (con `decided_by`, `planner` sin Ollama u `ollama` con él), una línea en el log de Render sin el texto de la petición y el recuento del mes en `/healthz/details` (`topic_doubtful_month`). Si ese recuento crece y Langfuse muestra respuestas ajenas que pasan, la comprobación con Haiku vuelve a estar sobre la mesa.

## Comprobación de producción

[`scripts/prod_check.py`](../scripts/prod_check.py) comprueba la API desplegada y escribe una tabla con cada comprobación. Sale con 1 si alguna falla:

| Comprobación | Bien si |
|---|---|
| `/healthz` | Responde 200 con `"status":"ok"`; espera hasta 120 segundos, lo que tarda en despertar |
| Base de datos | `/healthz/details` dice `"database": "ok"` |
| Conversor `/health` | La URL pública del conversor responde 200 |
| Conversión por la API | `POST /api/convert` con un texto corto devuelve un PDF; un 429 de límite del día no cuenta como fallo |
| IA | Una pregunta corta a `/api/ask` va al modelo (`"route": "llm"`) y responde. Se salta si `/healthz/details` dice `"ai": "budget_exhausted"` o si la API responde 429; falla con `"ai": "not_configured"` |

Cada ejecución despierta el conversor (unos 16 minutos de horas gratis), cuenta una conversión y una petición del día para la IP que la lanza y gasta una pregunta de la IA, unos 0,0003 $ del presupuesto del mes, con su traza en Langfuse. No usa secretos.

`GET /healthz/details` devuelve, sin secretos ni cantidades:

| Campo | Valores |
|---|---|
| `status` | `ok`, o `degraded` si la base no responde |
| `commit` | El commit desplegado en Render, o `unknown` fuera de Render |
| `database` | `ok`, `unavailable` o `not_configured` (sin `DATABASE_URL` o sin `SIGN_STORE_KEY`) |
| `counters` | `postgres` o `memory` |
| `converter` | `configured` si la API tiene `GOTENBERG_URL`; no llama al conversor, para no despertarlo |
| `ai` | `ok`, `budget_exhausted` o `not_configured` (sin `ANTHROPIC_API_KEY`) |
| `topic_doubtful_month` | Peticiones dudosas del filtro de tema en el mes |

La base se prueba con `SELECT 1` como mucho una vez cada 30 segundos.

Para lanzarla:

- Desde GitHub: **Actions > Comprobación de producción > Run workflow**, sobre `main`; las entradas permiten otra URL de la API y no llamar a la IA o al conversor. [`.github/workflows/prod-check.yml`](../.github/workflows/prod-check.yml) corre además los lunes a las 07:30 UTC. Tras cada despliegue conviene lanzarla a mano.
- En local, con el entorno de `scripts/` de `AGENTS.md`: `python scripts/prod_check.py`; `--api` cambia la URL, `--no-ai` no llama a la IA y `--no-convert` no despierta el conversor.

## Exportación semanal de Langfuse

Langfuse borra las trazas a los 30 días. [`.github/workflows/langfuse-export.yml`](../.github/workflows/langfuse-export.yml) guarda cada lunes a las 06:00 UTC los metadatos de los 7 días anteriores, sin el día en curso, como una copia descargable fuera de Langfuse.

- **Qué guarda:** un JSON comprimido con gzip con las observaciones y las puntuaciones del periodo, solo con los campos de una lista blanca. De cada observación: ids (`id`, `traceId`), tipo, nombre, horas, latencia, modelo, tokens, coste y, de sus metadatos, versión del prompt, resultado, latencia de la caja (`latency_seconds`) y los bloqueos de los guardrails (cuál, por qué y dónde). De cada puntuación: su id, la traza (`traceId`), la observación (`observationId`), el nombre, el valor, el tipo de dato (`dataType`), el origen y la hora.
- **Qué no guarda:** el texto de la petición, el del documento ni las acciones que devuelve la IA (`input` y `output`), ni `userId`, `sessionId` o el comentario de una puntuación. Ese texto se sigue borrando a los 30 días, como dicen [dpia.md](dpia.md) y `/privacidad`.
- **Dónde:** como artefacto `langfuse-export-<since>_<until>` de la ejecución, con 23 días de retención. Cada copia lleva metadatos de hasta 7 días, así que ninguno se conserva más de los 30 días con los que Langfuse borra las trazas ([dpia.md](dpia.md)). El resumen de la ejecución dice el periodo y cuántas observaciones y puntuaciones lleva.
- **Sin secretos:** si faltan `LANGFUSE_PUBLIC_KEY` o `LANGFUSE_SECRET_KEY` en los secretos de Actions, termina en verde con un aviso que nombra el que falta y no exporta nada.
- **Solo desde `main`:** como el monitor, la programación y el lanzamiento a mano corren desde la rama por defecto, y GitHub la desactiva igual tras 60 días sin actividad (`gh workflow enable langfuse-export.yml`).

Para lanzarla a mano y descargarla:

```sh
gh workflow run langfuse-export.yml
gh run list --workflow langfuse-export.yml
gh run download <id de la ejecución>
```

La primera ejecución, lanzada a mano desde `main` el 2026-12-16, terminó en verde en 2 min 50 s: 17 261 observaciones y 5295 puntuaciones del 2026-12-09 al 2026-12-15, en un artefacto de 610 643 bytes que caduca el 2027-01-08.

`gh run download` deja el fichero `.json.gz` en una carpeta con el nombre del artefacto; `gunzip -c` lo muestra como JSON.

En local, con las claves de Langfuse en el `.env` y el entorno de `scripts/` de `AGENTS.md`: `python scripts/langfuse_export.py`. `--since` y `--until` (`AAAA-MM-DD`, `until` excluido) cambian el periodo y `--output` la ruta. Sale con 0 si escribe el fichero, con 1 si Langfuse falla y con 2 si faltan claves o el periodo no es válido.

## Cabeceras de la web

[`netlify.toml`](../netlify.toml) añade a todas las rutas (`/*`) cinco cabeceras:

| Cabecera | Qué hace |
|---|---|
| `Content-Security-Policy` | Limita lo que carga la web al propio origen, la API de Render, la ingesta de Sentry en la UE (`*.ingest.de.sentry.io`), el worker de pdf.js y las URL `blob:` y `data:`. Las fuentes y las hojas de estilo solo pueden venir del propio origen (`font-src` y `style-src`). `script-src` admite `'wasm-unsafe-eval'` para compilar el WebAssembly del OCR y el del decodificador de .heic. Prohíbe meter la web en un marco (`frame-ancestors 'none'`) y los objetos incrustados |
| `Strict-Transport-Security` | Solo HTTPS durante un año, también en los subdominios |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | Niega cámara, micrófono, geolocalización, pago y USB; deja escribir en el portapapeles al propio origen, porque la app copia el enlace de firma |

A `/firmar/*`, la pantalla de quien firma, añade además `X-Robots-Tag: noindex, nofollow`.

### Ajustar la CSP

Si la web empieza a cargar algo de otro origen (otra URL de la API, un DSN de Sentry de otra región, otra fuente), la CSP lo bloquea y la consola del navegador muestra un error de *Content Security Policy*. Para admitirlo:

1. Añadir el origen a la directiva que toca en `netlify.toml`: `connect-src` para llamadas `fetch`, `style-src` para hojas de estilo, `font-src` para fuentes, `img-src` para imágenes.
2. Construir la web y abrirla servida con las cabeceras de `netlify.toml`, por ejemplo en un deploy de borrador de Netlify (`netlify deploy` sin `--prod`, que da una URL propia). Recorrer la landing y la app: abrir un PDF y una foto (la foto pasa por el OCR), rellenarlo, firmarlo, descargarlo y usar la caja de peticiones, sin errores de CSP en la consola.
3. `npm test` en `web/` comprueba que las cabeceras siguen declaradas y que las redirecciones de `/app` no cambian.

`script-src` no lleva nunca `'unsafe-eval'` ni `'unsafe-inline'`. Lleva `'wasm-unsafe-eval'` porque el OCR (tesseract.js) y el decodificador de .heic (heic-to, entrada `heic-to/csp`) compilan WebAssembly; esa fuente no permite `eval` de JavaScript, y la foto no sale del navegador. `'unsafe-inline'` va solo en `style-src`, porque la interfaz pinta atributos `style`.

## Alertas

### Sentry

Sentry recoge errores solo si están `SENTRY_DSN` en Render y `VITE_SENTRY_DSN` en la web. En cada uno de los dos proyectos, `web` y `api`, se crean dos reglas de alerta de issues (**Alerts > Create Alert > Issues**), con aviso por correo a la persona responsable y el entorno de producción:

| Regla | Condición | Frecuencia de aviso |
|---|---|---|
| Errores nuevos | Se crea una issue nueva (*A new issue is created*) | Una vez por issue |
| Pico de errores | Una issue recibe más de 20 eventos en 1 hora (*Number of events in an issue is more than 20 in 1h*) | Como mucho una vez por hora |

### Gasto de Anthropic

La caja de peticiones tiene un tope de 10 $ de saldo prepago, sin recarga automática. El proyecto recomienda dos ajustes en el workspace de Clipito Lite; los nombres y la ruta son los de la documentación de la Claude Console y se comprueban en la consola al configurarlos:

- **Monthly spend limit:** 10 $. Al llegar, las peticiones a Haiku fallan hasta el mes siguiente o hasta subir el límite.
- **Email notifications:** un aviso a 8 $, para saberlo antes de que la caja deje de responder.

Los dos están en **Spend limits** (`platform.claude.com/spending/spend-limits`), dentro de **Workspace limits**. El código no los fija ni los lee.

La API lleva además su propio contador del gasto del mes, con el tope de `ASK_MONTHLY_BUDGET_USD` (10 por defecto; un valor que no es un número mayor que 0 deja el de defecto y lo avisa en el log). Vive en la Postgres y sigue tras reiniciar el servicio (ver «Contadores y límites»); sin base, vive en memoria y se pone a cero al reiniciar. El tope real sigue siendo el límite del workspace. Las peticiones con la clave propia de la persona no cuentan para este presupuesto.

Con el presupuesto agotado, por el contador o porque Anthropic responde que no hay crédito o que se alcanzó el límite de gasto, la API responde 429 con `"error": "budget_exhausted"`. La caja dice entonces que la IA de la demo está en pausa y ofrece usar la clave propia. Lo que dice Anthropic pausa la caja un rato, no el mes: sin crédito o con el límite de gasto (402, o un 400 que habla de saldo o de límite), 10 minutos; con un 429 sin `retry-after`, 15 segundos, y el doble en cada 429 seguido, hasta 2 minutos. Mientras dura, la API responde 429 `budget_exhausted` sin llamar al modelo ni contar la petición, y `/healthz/details` dice `"ai": "budget_exhausted"`. Con el presupuesto agotado o la caja en pausa, las órdenes que planea la ruta de reglas siguen funcionando, porque no llaman al modelo ni cuentan. Al acabar, la siguiente petición vuelve a probar el modelo; una respuesta buena devuelve la pausa a 15 segundos. No hace falta reiniciar la API, y un reinicio empieza sin pausa. El log de Render dice «Anthropic responde …: la caja se pausa N s».

Cada llamada a Anthropic espera como mucho 15 segundos y el SDK la reintenta una vez ante un fallo pasajero (conexión, tiempo agotado, 408, 409, 429, 5xx o 529). Si el último intento acaba en 429, la API mira la cabecera `retry-after`: con ella es un límite de velocidad y la API responde 502, sin pausa; sin ella puede ser el límite de gasto del workspace o uno de velocidad, y la caja se pausa como dice el párrafo anterior.

## Docker Compose

`docker compose up` arranca las cuatro piezas en local: la web (nginx con el build de Vite) en `http://localhost:5173`, la API en `http://localhost:8000`, Ollama con `qwen2.5:1.5b` y Gotenberg en `127.0.0.1:3000`. La API espera a que Ollama y Gotenberg estén sanos. La web no hace de proxy: su build lleva `VITE_API_URL` (`http://localhost:8000` por defecto) y el navegador llama a la API directamente.

El job `docker` del CI construye las imágenes de la web y de la API con `docker compose build web api`, sin publicarlas, en cada pull request y en cada push a `staging` y `main`. No es obligatorio para fusionar.

### Comprobación del 16/12/2026

Sobre el commit aa08d49, en un Mac con Apple Silicon (imágenes `linux/arm64`), con el `.env` de desarrollo (clave de Anthropic y de Langfuse), sin ventanas:

| Paso | Resultado |
| --- | --- |
| `docker compose build web api` | 13 s, con la caché de capas de builds anteriores. Sin caché, en el job `docker` del CI (Ubuntu, `linux/amd64`), 58 s, con la API en 734 MB y la web en 151 MB |
| `docker compose up -d --build` | 69 s hasta volver la orden; las cuatro piezas `healthy` a los 81 s. Las imágenes de Ollama y Gotenberg ya estaban descargadas; el modelo no: `ollama pull qwen2.5:1.5b` tardó 61 s en un volumen nuevo |
| `GET :5173/` y `GET :5173/app/` | 200 en 27 y 26 ms; el JS de la app lleva `http://localhost:8000` |
| `GET :8000/healthz` | 200 `{"status":"ok"}` en 31 ms |
| `OPTIONS :8000/api/ask` con `Origin: http://localhost:5173` | 200 con `access-control-allow-origin: http://localhost:5173` |
| `POST :8000/api/ask`, «Fírmalo» sobre el contrato de muestra | 200 en 987 ms, `sign` con `route` `rules` y sin modelo. Es la primera petición del proceso: carga Presidio |
| `POST :8000/api/ask`, «¿Cuánto dura el contrato?» | 200 en 766 ms, `answer` con la cita de la página 2, `claude-haiku-5-5`, `route` `llm`, 0,0001 $ en Langfuse |
| `POST :8000/api/convert` de `docs/samples/carta-ejemplo.docx` (954 bytes) | 200 en 1,07 s: un PDF 1.7 de una página y 8440 bytes |
| `docker compose down` | Para y borra los cuatro contenedores y la red; el volumen del modelo se queda |

| Imagen | Tamaño en disco |
| --- | --- |
| `clipito-class-159-web` (nginx 1.29.4) | 151 MB |
| `clipito-class-159-api` (Python 3.12.8) | 723 MB |
| `ollama/ollama:0.12.6` | 7,84 GB |
| `gotenberg/gotenberg:9.15.0-libreoffice` | 1,31 GB |
| Volumen `ollama-models` con `qwen2.5:1.5b` | 986 MB |

El nombre de las imágenes de la web y de la API lleva el de la carpeta del proyecto (aquí, el worktree `clipito-class-159`).

Observaciones:

- Las dos peticiones las decidieron las reglas del filtro de tema, así que la API no llamó a Ollama (`check` en `api/guards/topic.py` solo le pregunta cuando las reglas no deciden). La comprobación prueba que Ollama arranca y tiene el modelo, no una respuesta suya.
- La API escribe al arrancar un aviso de `tldextract`: no puede guardar la lista de sufijos en `/home/app/.cache` porque el usuario `app` no tiene carpeta de inicio (`useradd --no-create-home` en `api/Dockerfile`). Funciona con la copia que trae el paquete.

## Desplegar

**Blueprint de Render.** [`render.yaml`](../render.yaml) declara todo lo que corre en Render, en un solo workspace y en Fráncfort: dos servicios web gratis, la API `clipito-lite-api` y el conversor `clipito-lite-gotenberg`, y la base `clipito-lite-db`. Los dos servicios comparten las 750 horas gratis al mes del workspace: con el monitor 22 horas al día, la API gasta como mucho unas 687 en un mes de 31 días y deja unas 63 al conversor (ver «Horas gratis de Render»). La Postgres gratis tiene 1 GB, es la única gratis del workspace y caduca 30 días después de crearse, con 14 días de gracia antes de que Render la borre (ver «Base de los envíos»). Render genera tres valores con `generateValue`: en la API, `SIGN_STORE_KEY`, de la que la API deriva con HKDF la clave que cifra los envíos, y `METRICS_TOKEN`, y en el conversor, `GOTENBERG_API_BASIC_AUTH_PASSWORD`. Y da a la API otros dos: `DATABASE_URL`, tomada de la base, y `GOTENBERG_PASSWORD`, copiada del conversor. Nadie escribe ninguno de los cinco.

**API en Render.** Render despliega solo cada push a la rama enlazada (`staging`). Para eso, la app de GitHub de Render tiene que estar instalada con acceso a este repositorio (GitHub, **Settings > Applications**); sin ella, el servicio funciona, pero los pushes no lo despliegan. Para desplegar a mano, en el servicio, **Manual Deploy > Deploy latest commit**. Al terminar, `https://clipito-lite-api.onrender.com/healthz` devuelve `{"status":"ok"}`. El commit en marcha está en `commit` de `/healthz/details` y en **Events** del servicio.

**Métricas y documentación de la API.** El Blueprint genera `METRICS_TOKEN` (`generateValue: true`) al sincronizarlo. Con ese token definido, `/metrics` pide la cabecera `Authorization: Bearer <METRICS_TOKEN>`; sin esa cabecera o con otro token responde 401. Sin `METRICS_TOKEN` (local, Docker Compose y tests), `/metrics` queda abierta. Para leerla, se copia el valor de **clipito-lite-api > Environment** y se llama `curl -H "Authorization: Bearer <METRICS_TOKEN>" https://clipito-lite-api.onrender.com/metrics`. En producción nadie llama a `/metrics`: el monitor usa `/healthz`. `/docs`, `/redoc` y `/openapi.json` no existen en Render, porque `render.yaml` no declara `API_DOCS`; solo se activan en local, con `API_DOCS=true` de `.env.example`.

**Base de los envíos.** [`render.yaml`](../render.yaml) declara la base `clipito-lite-db` (Postgres gratis de Render, Fráncfort) y da a la API `DATABASE_URL`, tomada de la base con `fromDatabase`, y `SIGN_STORE_KEY`, que Render genera (`generateValue: true`). Las crea el Blueprint al sincronizarlo: **Blueprints > clipito-lite > Manual sync**, o su despliegue automático cuando cambia `render.yaml` en la rama enlazada. Ninguna de las dos se escribe a mano. Las tablas `sign_requests` y `usage_counters` se crean solas con la primera petición que las usa.

**Web en Netlify.** La publica el job `publish` de [`ci.yml`](../.github/workflows/ci.yml) con cada push a `main`, cuando han pasado todos los demás jobs. Los pasos los decide [`scripts/publish.py`](../scripts/publish.py):

1. Lee el commit publicado en `https://lite.clipito.app/version.json` y lo compara con el nuevo. Si no ha cambiado nada de lo que construye la web, no publica: cada publicación gasta créditos de Netlify.
2. Si ha cambiado el código de rellenar, firmar o enviar, exige que ese código haya pasado la corrida con contratos reales. Si no, el job falla y la web publicada se queda como está.
3. Construye, publica y espera a que la web diga el commit nuevo y llegue con las cabeceras de `netlify.toml`.
4. Comprueba siempre, también cuando no publica, que la API de Render sirve el mismo código de `api/` que `main`.

La clave de Netlify es el secreto `NETLIFY_AUTH_TOKEN` del entorno `production` de GitHub, que solo puede usar `main`. Se crea en Netlify (**User settings > Applications > Personal access tokens**) y se pega en GitHub (**Settings > Environments > production**). Si caduca, el job falla en «Publish».

**Contratos reales.** Con el commit ya en `staging`:

```sh
python scripts/real_contracts.py --docs ../clipito-contracts
```

Pasa cada documento de `manifest.json` por los cinco navegadores, con la IA real, y deja en el commit el estado `real-contracts`. Las respuestas de la IA sobre los huecos se guardan en `answers/`, junto al manifiesto, y se reutilizan mientras no cambien `api/ask` ni `api/guards`, así que la primera corrida cuesta alrededor de 1 $ y las siguientes, céntimos (`--fresh` las pide de nuevo). Una petición de IA rechazada, una firma que no aparece o un error en la consola cuentan como fallo. Los documentos son de terceros y viven fuera del repositorio. Con `--only` y `--project` es una corrida parcial, que no apunta nada.

**Publicar la web a mano**, si GitHub no responde, con la [Netlify CLI](https://docs.netlify.com/cli/get-started/) y desde la raíz del repositorio:

```sh
cd web
VITE_API_URL=https://clipito-lite-api.onrender.com \
VITE_SENTRY_DSN="$(grep '^VITE_SENTRY_DSN=' ../.env | cut -d= -f2-)" \
npm run build
grep -q 'ingest.de.sentry.io' dist/assets/app-*.js && echo "Sentry en el build" || echo "FALTA VITE_SENTRY_DSN"
printf '{"commit":"%s"}\n' "$(git rev-parse HEAD)" > dist/version.json
cd ..
netlify deploy --prod --no-build --dir web/dist --site clipito-lite-demo
```

Vite mete `VITE_API_URL` y `VITE_SENTRY_DSN` en el build, y solo en el build: cambiarlas después no hace nada hasta construir otra vez. Sin `VITE_API_URL`, la caja de peticiones no llega a la API. Sin `VITE_SENTRY_DSN`, la web no manda errores a Sentry: los fallos no previstos, como el «Algo ha fallado» de la firma con certificado (#186), no se ven. Vite lee los `.env` de `web/`, no el `.env` de la raíz del repositorio, por eso el comando toma el DSN de `../.env` (el del proyecto `web` de Sentry, distinto de `SENTRY_DSN` de la API). Si no está ahí, se copia de Netlify (**Site configuration > Environment variables**) o de Sentry (proyecto `web` > **Settings > Client Keys (DSN)**). La comprobación con `grep` avisa antes de publicar un build sin Sentry. `--no-build` publica `web/dist` tal cual, sin que Netlify vuelva a construir.

### Conversor en Render

El servicio `clipito-lite-gotenberg` convierte a PDF los documentos que recibe `/api/convert`. Está declarado en [`render.yaml`](../render.yaml), en el mismo Blueprint y el mismo workspace que `clipito-lite-api`, con el que comparte las 750 horas gratis del mes (ver «Si el conversor duerme o falla»). Cada push a `staging`, la rama del Blueprint, sincroniza el Blueprint: Render crea el conversor si no existe y pone las tres variables `GOTENBERG_*` de la API, sin pasos en el panel ni valores escritos a mano. Render descarga la imagen fijada, sin construir nada desde el repositorio.

Lo que declara `render.yaml` para el conversor:

| Ajuste | Valor |
|---|---|
| Nombre | `clipito-lite-gotenberg` |
| Origen | Imagen ya construida (`runtime: image`): `docker.io/gotenberg/gotenberg:9.15.0-libreoffice`, la misma versión que `docker-compose.yml`. Es la variante solo con LibreOffice, sin Chromium; con LibreOffice 26.8 lee el texto de las tablas de Pages 14, que la 8.15.3 perdía |
| Plan y región | Free, Frankfurt |
| Puerto | Variable `PORT` = `3000`, el puerto en el que escucha Gotenberg |
| Docker Command | `gotenberg --api-enable-basic-auth`: pide autenticación básica en todas las rutas salvo `/health`. La imagen no trae Chromium, así que no hay rutas de Chromium que apagar y Gotenberg 9 no acepta `--chromium-disable-routes` |
| Health Check Path | `/health` |
| Usuario | `GOTENBERG_API_BASIC_AUTH_USERNAME` = `clipito-lite`, un valor fijo y no secreto; la API usa el mismo en `GOTENBERG_USERNAME` |
| Contraseña | `GOTENBERG_API_BASIC_AUTH_PASSWORD` con `generateValue: true`: Render la genera al crear la variable y la conserva al sincronizar; la API la copia en `GOTENBERG_PASSWORD` con `fromService` en cada sincronización |

La API llama a `GOTENBERG_URL` = `https://clipito-lite-gotenberg.onrender.com`, la URL pública, porque un servicio gratis de Render no recibe tráfico de la red privada. Sin usuario o sin contraseña, la API llama sin autenticación y Gotenberg responde 401.

**Comprobarlo**, desde la raíz del repositorio y sin conocer la contraseña (la primera llamada puede tardar un minuto si el servicio dormía):

- `curl https://clipito-lite-gotenberg.onrender.com/health` devuelve 200 sin credenciales.
- `curl -s -o /dev/null -w '%{http_code}\n' -X POST https://clipito-lite-gotenberg.onrender.com/forms/libreoffice/convert` devuelve `401`.
- De punta a punta, por la API: `curl -H 'X-Client-Id: prueba-despliegue' -F file=@docs/samples/carta-ejemplo.docx https://clipito-lite-api.onrender.com/api/convert -o carta.pdf` deja un PDF, así que la API tiene la URL y la contraseña buenas. Cuenta como una de las 20 conversiones del día de ese cliente y como una de las de esa IP (20, o las de `CONVERT_LIMIT_PER_IP`).

**Si Render añade un sufijo al nombre.** Si `clipito-lite-gotenberg.onrender.com` ya está ocupado, Render da al servicio la URL con un sufijo, que muestra en su página, y la conversión por la API responde 502 `converter_unavailable`. Se cambia `GOTENBERG_URL` en `render.yaml` por la URL con el sufijo y se hace push a `staging`. Pasa lo mismo si en el workspace queda un `clipito-lite-gotenberg` antiguo fuera del Blueprint que ocupa el nombre.

**Conversor creado a mano en otro workspace (limpieza opcional).** El despliegue no lo necesita: la API usa el del Blueprint, y dejarlo no rompe nada. Si existe un `clipito-lite-gotenberg` creado a mano en otro workspace, se puede borrar en **Settings > Delete Web Service** de ese workspace la próxima vez que alguien entre en el panel. La única excepción es que ocupe el nombre y el del Blueprint reciba un sufijo: entonces se aplica el párrafo anterior.

**Cambiar de versión.** Se cambia la etiqueta de la imagen en `docker-compose.yml` y, a la vez, en `image.url` de `render.yaml`. Con el push a `staging`, Render sincroniza el Blueprint y despliega la nueva. Para volver a la 8.15.3 se revierte el commit del cambio (imagen y `dockerCommand`, que con la 8 era `gotenberg --api-enable-basic-auth --chromium-disable-routes=true`) y se hace push a `staging`; si hace falta antes, **Deploys** de `clipito-lite-gotenberg` > **Rollback** al último deploy de la 8.15.3. Con la 8.15.3 los `.pages` de Pages 14 vuelven a salir sin el texto de las tablas.

## Volver atrás

**API en Render.** En **Deploys**, elegir el último deploy bueno y pulsar **Rollback**. Desde el panel, el rollback desactiva los deploys automáticos, para que el siguiente push no vuelva a meter el fallo. Con el fallo corregido, se reactivan en **Settings** del servicio. Otra vía: **Manual Deploy > Deploy a specific commit**, que también los desactiva. El conversor se vuelve atrás igual, en **Deploys** de `clipito-lite-gotenberg`.

**Web en Netlify.** En **Deploys** del sitio `clipito-lite-demo`, abrir el último deploy bueno y pulsar **Publish deploy**. Netlify lo sirve al momento, sin construir. El siguiente push a `main` vuelve a publicar lo que haya en `main`: antes hay que revertir allí el fallo.

## Copias y recuperación

### Qué hay que respaldar

- **Datos de usuarios:** no hay base de datos de usuarios. Los archivos y *Tus datos* viven en el navegador de cada persona. Los recuentos diarios de peticiones, de envíos, de conversiones y de sellos y el gasto del mes viven en `clipito-lite-db`, con el id y la IP en HMAC (ver «Contadores y límites»); se pierden con la base y no se respaldan. Los documentos que se convierten no se guardan.
- **Envíos a firmar:** viven cifrados en `clipito-lite-db` y se borran a los 30 días del envío si nadie responde, o 7 días después de la respuesta: como mucho, unos 37 días. No se respaldan (ver «Base de los envíos»).
- **Código y configuración:** todo está en GitHub: la API, la web, [`render.yaml`](../render.yaml) (la API, el conversor y la base), [`netlify.toml`](../netlify.toml) y los workflows de [`.github/workflows/`](../.github/workflows/). No hace falta otra copia.
- **Variables y secretos:** viven en Render, Netlify y los secretos de Actions, no en el repositorio. Se apuntan dónde está cada uno (tabla de abajo) y se regeneran si se pierden; no se copian a ningún sitio.
- **Langfuse:** las trazas se borran a los 30 días; la exportación semanal guarda una copia de los metadatos durante 23 días (ver «Exportación semanal de Langfuse»).
- **Errores:** Sentry los guarda 30 días y no se respaldan.

### Variables y secretos

| Variable | Dónde vive | Cómo se recupera |
|---|---|---|
| `ANTHROPIC_API_KEY` | Render (secreto) | Crear una clave nueva en el workspace de Clipito Lite de la Claude Console, revocar la anterior y pegarla en Render |
| `ANTHROPIC_MODEL_SONNET`, `ANTHROPIC_MODEL_HAIKU`, `ASK_LIMIT_PER_CLIENT`, `ASK_LIMIT_PER_IP`, `CONVERT_LIMIT_PER_IP` y `PORT` de la API | `render.yaml` | Están en el repositorio |
| `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` | Render y secretos de Actions (`ai-usage.yml`, `langfuse-export.yml`) | Crear un par nuevo en los ajustes del proyecto de Langfuse, borrar el anterior y pegarlo en los dos sitios |
| `LANGFUSE_HOST` | Render y secretos de Actions | Es la dirección de Langfuse Cloud en la UE, la misma de `.env.example` |
| `SENTRY_DSN` | Render | El DSN del proyecto `api` en los ajustes de Sentry |
| `NETLIFY_AUTH_TOKEN` | GitHub, entorno `production` | Netlify, **User settings > Applications > Personal access tokens** |
| `VITE_SENTRY_DSN` | GitHub, entorno `production` | El DSN del proyecto `web` en los ajustes de Sentry |
| `VITE_API_URL` | `ci.yml` | La URL del servicio en Render |
| `ALLOWED_ORIGINS` | Render | `https://lite.clipito.app` y la URL `*.netlify.app` del sitio, separadas por comas |
| `GOTENBERG_API_BASIC_AUTH_USERNAME` y `GOTENBERG_USERNAME` | `render.yaml`, en el conversor y en la API | Están en el repositorio; si cambia el usuario, se cambia en los dos a la vez |
| `GOTENBERG_API_BASIC_AUTH_PASSWORD` | Render, servicio `clipito-lite-gotenberg` (secreto que genera Render con `generateValue`) | No se recupera: Render genera otra al volver a crear el servicio. Para cambiarla, se borra en **Environment** del conversor y se sincroniza el Blueprint (push a `staging` o **Manual Sync** del Blueprint): Render genera una nueva |
| `GOTENBERG_PASSWORD` | Render, servicio `clipito-lite-api`, copiada de `GOTENBERG_API_BASIC_AUTH_PASSWORD` con `fromService` | Cada sincronización del Blueprint la vuelve a copiar; nadie la escribe |
| `GOTENBERG_URL` | `render.yaml`, en la API | Está en el repositorio; si Render añade un sufijo al nombre del conversor, ver «Conversor en Render» |
| `TIMESTAMP_URL` | Opcional; no está en `render.yaml` ni en Render | Sin valor, la API usa la autoridad pública y gratuita de DigiCert, `http://timestamp.digicert.com`, como en `.env.example`. Se define en Render solo para cambiar de autoridad RFC 3161 |
| `GITHUB_TOKEN` | Actions | Lo crea GitHub en cada ejecución |
| `DATABASE_URL` | Render, desde `render.yaml` (`fromDatabase` de `clipito-lite-db`) | La pone el Blueprint al sincronizarlo |
| `SIGN_STORE_KEY` | Render, generada por el Blueprint (`generateValue: true`) | No se copia a ningún sitio. Si se borra o cambia, los envíos guardados dejan de poder leerse (ver «Base de los envíos») y los contadores del día y el gasto del mes empiezan de cero (ver «Contadores y límites») |
| `METRICS_TOKEN` | Render, generada por el Blueprint (`generateValue: true`) | No se copia a ningún sitio; se lee en el panel de Render para llamar a `/metrics` (ver «Métricas y documentación de la API») |
| `APP_ENV` | Opcional; no está en `render.yaml` ni en Render | En Render no hace falta: la API sabe que está en producción porque Render pone `RENDER`. Fuera de Render, `APP_ENV=production` hace lo mismo (ver «Base de los envíos») |

El resto de variables de `.env.example` no se definen en Render. `ASK_MODEL` tampoco: activa el modelo simulado y es solo para la [prueba de carga](load-test.md). Sin `SIGN_LIMIT_PER_CLIENT`, la API admite 20 envíos y firmas por móvil al día por id anónimo y por IP.

### Base de los envíos

- **Caducidad:** según la [documentación de Render](https://render.com/docs/free), «Free Render Postgres databases expire 30 days after creation»: la base caducada no se puede usar salvo que pase a un plan de pago, hay 14 días de gracia para hacerlo y después Render la borra con todos sus datos. Render avisa por correo antes de la caducidad y antes del fin de la gracia. Solo puede haber una Postgres gratis activa por workspace.
- **Fechas de `clipito-lite-db`:** creada el 15 de diciembre de 2026, caduca el 14 de enero de 2027 y Render la borra el 28 de enero de 2027. [`.github/workflows/db-expiry.yml`](../.github/workflows/db-expiry.yml) corre cada día a las 07:15 UTC y abre la issue `Caduca la base de datos` desde 7 días antes, el 7 de enero de 2027, si no hay una abierta. Como el monitor, solo corre desde `main`.
- **Qué pasa al caducar:** `/api/sign-requests` responde 502 hasta que haya base, así que no se pueden crear envíos ni abrir los que esperaban firma. Los contadores vuelven a memoria (ver «Contadores y límites»). Al borrarla se pierden los envíos que estaban esperando firma y quien esperaba una firma tiene que enviar de nuevo.
- **Qué hacer:** lo decide la autora. Para seguir gratis, borrar la base en Render y sincronizar el Blueprint: crea otra y vuelve a dar `DATABASE_URL` al servicio; después, cambiar `DB_CREATED_ON` en `db-expiry.yml` por la fecha nueva. Para conservar los datos, pasarla a un plan de pago antes del 28 de enero de 2027: la más barata de render.com/pricing cuesta 6 $ al mes, con 256 MB y el almacenamiento a 0,30 $ por GB (consultado el 15 de diciembre de 2026).
- **Límites del plan free:** 1 GB fijo, una sola Postgres gratis activa por workspace y sin copias de seguridad. Render puede reiniciarla o pararla por mantenimiento en cualquier momento.
- **Si cambia `SIGN_STORE_KEY`:** lo guardado con la clave anterior deja de poder abrirse. Las rutas de esos envíos responden 502 hasta que caducan, en unos 37 días como mucho; los nuevos funcionan con la clave nueva.
- **Borrado de lo vencido:** la API borra los envíos y las firmas por móvil vencidos al arrancar, en cada creación y lectura de `/api/sign-requests` y, como mucho una vez cada seis horas, en segundo plano tras una llamada a `/healthz`. El monitor llama a `/healthz` cada 5 minutos salvo de 03:00 a 04:59 UTC (ver «Monitor»), así que en esa ventana lo vencido puede esperar a la primera petición. La limpieza no retrasa la respuesta, y un fallo del almacén se registra en el log sin cambiar el 200 de `/healthz`.
- **Si falta `DATABASE_URL` en producción:** la API está en producción si existe `RENDER` o si `APP_ENV=production`. Sin `DATABASE_URL`, arranca igual (la caja de peticiones, la conversión y el sello siguen), registra el error en el log, manda un evento a Sentry y `/api/sign-requests` responde 503 `not_configured` sin guardar nada en memoria. Se arregla sincronizando el Blueprint, que vuelve a dar `DATABASE_URL` al servicio.
- **Si falta `SIGN_STORE_KEY`:** con `DATABASE_URL` y sin clave, `/api/sign-requests` y `DELETE /api/me` responden 502 sin guardar ni borrar nada, y el log de Render dice que falta la clave, sin su valor. Se arregla sincronizando el Blueprint.

### Volver a desplegar desde cero

Si se pierde un servicio de Render o el sitio de Netlify, se vuelven a crear desde el repositorio. Tiempo: a medir. Se cronometra el primer redespliegue desde cero, con los pasos de abajo en su orden, y el resultado se anota en este párrafo con su fecha.

1. **API, conversor y base:** crear el Blueprint en Render desde `render.yaml`, que crea los dos servicios, la base `clipito-lite-db`, `DATABASE_URL` y `SIGN_STORE_KEY`, y rellenar los secretos de la API marcados `sync: false`, como en «Deploy» del [README](../README.md#deploy). Comprobar que `/healthz` devuelve `{"status":"ok"}`.
2. **Conversor:** lo crea el mismo Blueprint, con una contraseña nueva que Render genera y copia en la API; no se escribe ningún valor. Se comprueba como en «Conversor en Render».
3. **Web:** crear en Netlify un sitio `clipito-lite-demo` sin conectarlo al repositorio (lo publica el CI, y conectado se construiría dos veces), apuntarle el dominio `lite.clipito.app` y guardar `NETLIFY_AUTH_TOKEN` y `VITE_SENTRY_DSN` en el entorno `production` de GitHub. El siguiente push a `main` lo publica; también se puede publicar a mano, como en «Desplegar».
4. **Si cambia la URL de la API:** ponerla en `VITE_API_URL` de `.github/workflows/ci.yml` y en `API` de `scripts/publish.py`, en `connect-src` de `netlify.toml` (ver «Ajustar la CSP») y en la URL de la API de `.github/workflows/monitor.yml`.
5. **Si cambia la URL de la web:** ponerla en `ALLOWED_ORIGINS` de Render y en las dos URL de la web de `.github/workflows/monitor.yml`.
6. **Actions:** comprobar que están los secretos `LANGFUSE_*` y que el monitor y la exportación están activos (ver «Reactivarlo»). Lanzar el monitor una vez a mano y comprobar que termina en verde.

## Si falla la caja de peticiones

Al abrir la landing, las páginas legales o `/app/`, la web llama una vez a `/healthz` en segundo plano para despertar la API. Si una petición tarda más de 4 segundos y ni `/healthz` ni otra petición han confirmado todavía en esa página que la API responde, la caja cambia los puntos de espera por «Despertando…». Enviar a firmar hace lo mismo con el botón, que pasa de «Enviando…» a «Despertando…», y la pestaña *Móvil* con «Preparando el código…»; al convertir, el aviso de que el conversor está despertando sale a los 4 segundos en vez de a los 8.

Si una petición no llega a la API (fallo de red, intento cortado o 502, 503 o 504 sin respuesta de la API), la caja muestra «Despertando…» y la reintenta con esperas de 2, 4, 8 y 16 segundos durante 60 segundos como mucho. Cada intento se corta a los 40 segundos.

Si la API no responde en esos 60 segundos, la caja dice que el asistente no está disponible y que se pruebe en un rato. La web no descuenta ese intento de las peticiones del día.

Por orden:

1. **API viva:** `https://clipito-lite-api.onrender.com/healthz` devuelve `{"status":"ok"}`. Si tarda un minuto, Render estaba dormido; si falla, los **Logs** del servicio en Render dicen por qué.
2. **Errores:** el proyecto `api` de Sentry, y el `web` si el fallo es del navegador.
3. **Trazas:** Langfuse, proyecto de Clipito Lite, **Tracing**: si la petición llegó, qué guardrail la paró, qué devolvió Haiku y cuánto tardó. La puntuación `user_feedback` de la traza es 0 si la persona marcó la respuesta con 👎 y 1 si la marcó con 👍; cómo leer la tasa de 👍, en [model-card.md](model-card.md).
4. **Saldo de Anthropic:** el saldo y el límite del workspace en la Claude Console. Sin saldo, con el límite alcanzado o con el contador mensual agotado, la API devuelve 429 con `"error": "budget_exhausted"`; ver «Gasto de Anthropic». Un 502 indica otro fallo de Haiku.
5. **Límites diarios:** 50 peticiones por persona, 300 por IP y 500 por app al día. 50 al día es el límite de esta demo; en un producto real, más uso vendría de una suscripción (Clipito Plus) o de la clave de Anthropic de cada persona. Viven en la Postgres y siguen tras reiniciar la API (ver «Contadores y límites»). Una clase que comparte una wifi sale por una sola IP, así que `render.yaml` pone `ASK_LIMIT_PER_IP` a 300 (sin él, 50). El gasto sigue acotado: 300 peticiones a unos 0,0001 $ cada una son unos 0,03 $, y por encima están el límite de la app, el presupuesto del mes y el saldo prepago de 10 $. El valor se aplica al sincronizar el Blueprint (push a `staging` o **Manual sync**); un cambio solo en el panel de Render puede volver al valor de `render.yaml` en la sincronización siguiente. El límite por persona sigue en 50 (`ASK_LIMIT_PER_CLIENT`, declarado en `render.yaml`), y las preguntas de después (`ASK_QUESTION_LIMIT`) también cuentan por IP. Las conversiones son 20 al día por persona y 20 por IP: ese día sube también `CONVERT_LIMIT_PER_IP` en `render.yaml` y vuelve a 20 después. Pasadas las 50, una persona sigue con hasta 20 preguntas más (`ASK_QUESTION_LIMIT`), y una petición de acciones recibe 429 con `"error": "actions_limit_reached"`. Con las preguntas agotadas o el límite de la app alcanzado, la API devuelve 429 con `"error": "limit_reached"`. Solo cuentan las peticiones que llegan al modelo. Las órdenes que planea la ruta de reglas no cuentan y siguen funcionando con cualquier límite alcanzado.
6. **Origen permitido:** `ALLOWED_ORIGINS` en Render tiene que incluir el origen desde el que se abre la web (`https://lite.clipito.app` y la URL `*.netlify.app`). Si falta, el navegador bloquea la respuesta por CORS.
7. **CSP:** la consola del navegador. Un error de *Content Security Policy* en la llamada a la API indica que `connect-src` no admite su origen; ver «Ajustar la CSP».

## Si el conversor duerme o falla

El conversor se duerme tras 15 minutos sin conversiones. El monitor no lo llama, para no gastar horas gratis. La primera conversión tras una pausa despierta el servicio, y Render tarda alrededor de un minuto. Mientras, la web muestra «Convirtiendo…» y, a los 8 segundos, avisa de que el conversor está despertando y puede tardar hasta un minuto. La API espera a Gotenberg 90 segundos como mucho, y la web corta la petición a los 120.

Cómo responde la API:

- **502 `converter_unavailable`:** Gotenberg no responde en 90 segundos, rechaza la conexión, responde 401, 403 o 5xx, o no devuelve un PDF. También si la API no tiene `GOTENBERG_URL`: entonces llama a `http://localhost:3000`, que en Render no responde. La web dice que el conversor no responde y que se pruebe en un minuto. No cuenta en el límite del día.
- **422:** el archivo pasa de 20 MB (`file_too_large`), no es de un tipo que se convierte (`unsupported_type`), llega vacío (`empty_file`) o Gotenberg lo rechaza (`conversion_failed`).
- **429 `limit_reached`:** ese cliente o esa IP ya convirtieron 20 documentos hoy.

Límites del plan gratis:

- **Memoria:** el servicio tiene 512 MB y 0,1 CPU. Un documento grande puede tardar o pasar de la memoria; entonces Render reinicia el servicio y la API responde 502.
- **Horas gratis:** Render da 750 horas al mes por workspace, y la API y el conversor comparten las del suyo. Con el monitor 22 horas al día, la API gasta como mucho unas 687 en un mes de 31 días. Al conversor le quedan unas 63, unas 235 conversiones tras una pausa a unos 16 minutos despierto cada una. Cada visita de noche o conversión resta de esas horas. Si se acaban, Render suspende hasta el mes siguiente todos los servicios gratis del workspace, la API incluida, y el monitor lo ve como una caída de la API. Las cuentas y qué hacer si se acercan al límite, en «Horas gratis de Render».
- **De noche:** de 03:10 a 04:59 UTC la API también se duerme. Una conversión en esa ventana puede tener que despertar la API y el conversor; si pasan los 120 segundos de la web, dice que el conversor no responde y que se pruebe en un minuto.

Por orden:

1. **Conversor vivo:** `https://clipito-lite-gotenberg.onrender.com/health` (o la URL de `GOTENBERG_URL`) devuelve 200. Si tarda un minuto, dormía; si falla, los **Logs** y los **Events** de `clipito-lite-gotenberg` dicen por qué, también si se reinició por memoria.
2. **URL y credenciales:** si `/health` responde y la conversión por la API da 502, `GOTENBERG_URL` no es la del servicio (ver «Si Render añade un sufijo al nombre» en «Conversor en Render») o la API no tiene la contraseña actual del conversor: una sincronización del Blueprint la vuelve a copiar.
3. **Horas gratis:** si `clipito-lite-gotenberg` está suspendido, se acabaron las horas del mes del workspace, y la API también lo está.

## Si falla el sello de tiempo

La firma con certificado pide su sello de tiempo a `POST /api/timestamp`, y la API lo pide a la autoridad de `TIMESTAMP_URL` (por defecto, la pública de DigiCert). Es una dependencia externa y gratuita, sin acuerdo de servicio: si cae, la firma sigue funcionando sin sello.

Cómo responde la API:

- **502 `timestamp_unavailable`:** la autoridad no responde en 10 segundos, responde con un estado HTTP distinto de 200 o con un estado RFC 3161 de rechazo, o devuelve un sello que no es de esa huella o de esa petición (nonce). No cuenta en el límite del día.
- **422 `invalid_hash`:** la huella no es un SHA-256 en hexadecimal o el cuerpo pasa de 1 KB.
- **429 `limit_reached`:** ese cliente o esa IP ya pidieron 50 sellos hoy.

La web corta la petición a los 20 segundos. Ante cualquier fallo firma sin sello y lo avisa («Firmado, pero sin sello de tiempo»); no manda el error a Sentry, porque es un caso esperado. Los fallos se ven en los **Logs** de `clipito-lite-api` como respuestas 502 de `POST /api/timestamp`. Si duran, se comprueba que la autoridad responde y, si hay que cambiarla, se define `TIMESTAMP_URL` en Render con otra autoridad RFC 3161 que use SHA-256.

Al firmar un envío, la API sella también el SHA-256 del documento firmado con la misma autoridad, sin pasar por `POST /api/timestamp` ni gastar su cupo diario, y guarda el sello cifrado con el envío. Si la autoridad no responde en 10 segundos o falla, la firma se guarda igual, sin sello: el registro de firma dice que no hay sello y el log de `clipito-lite-api` muestra «Firma sin sello de tiempo», sin aviso a Sentry.

## Si llega una issue `Caída`

1. Abrir el enlace a la ejecución: el resumen dice qué URL fallan y con qué código o error.
2. Si falla la API, seguir «Si falla la caja de peticiones» desde el paso 1. Si falla la web, mirar el último deploy en Netlify y si el dominio responde.
3. Si el fallo viene de un despliegue, volver atrás (ver «Volver atrás»).
4. No hace falta cerrar la issue: el monitor la cierra cuando las tres URL vuelven a estar bien. Si alguien la cierra a mano y el servicio sigue caído, la ejecución siguiente abre otra.
