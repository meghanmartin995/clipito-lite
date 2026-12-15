# Operación

Cómo se vigila Clipito Lite en producción, cómo se conservan sus registros, qué alertas hay que crear y cómo se despliega, se vuelve atrás, se recupera desde cero y se atiende una caída. La web está en Netlify (sitio `clipito-lite-demo`, dominio `lite.clipito.app`) y la API en Render (`https://clipito-lite-api.onrender.com`), con el conversor Gotenberg (`clipito-lite-gotenberg`) y la base de los envíos (`clipito-lite-db`) en el mismo Blueprint y el mismo workspace de Render (ver «Desplegar»).

## Monitor

[`.github/workflows/monitor.yml`](../.github/workflows/monitor.yml) comprueba cada 10 minutos, solo de día, tres URL:

- `https://clipito-lite-api.onrender.com/healthz`: bien si responde 200 y el cuerpo trae `"status":"ok"`.
- `https://lite.clipito.app`: bien si responde 200 tras seguir las redirecciones.
- `https://lite.clipito.app/app/`: igual.

Cada intento espera hasta 60 segundos, lo que cubre el minuto que tarda Render en despertar. Si un intento falla (código distinto de 200, error de red, DNS o TLS), el monitor espera 20 segundos y lo repite. Una URL está caída solo si fallan los dos intentos. El job tiene un límite de 9 minutos y dos ejecuciones no se solapan.

Con alguna URL caída, el monitor abre una issue con el título `Caída` o comenta en la que ya está abierta, y después la ejecución termina en fallo. Cuando las tres URL vuelven a estar bien, comenta que el servicio ha vuelto, cierra la issue y la ejecución termina en verde. La issue y los comentarios llevan la URL, el código o el error, la hora y el enlace a la ejecución. El resumen de cada ejecución en Actions trae la tabla de URL, estado, código e intentos, y lo que ha hecho con la issue. La insignia «Monitor» bajo el título del README muestra el estado de la última ejecución en `main`.

Las ejecuciones programadas van de 06:00 a 21:50 UTC: la última comprobación sale a las 21:50 UTC (22:50 en Madrid en invierno y 23:50 en verano). De día, una llamada cada 10 minutos mantiene despierta la API, que en el plan gratis de Render se duerme tras 15 minutos sin tráfico. De noche no hay ejecuciones: la API se duerme unos 15 minutos después de la última comprobación, para dejar horas gratis al conversor (ver «Si el conversor duerme o falla»), el primer acceso tarda alrededor de un minuto y no hay avisos de caída. Una caída nocturna abre la issue `Caída` en la primera ejecución de las 06:00 UTC. El lanzamiento a mano funciona a cualquier hora. GitHub puede retrasar unos minutos las ejecuciones programadas en horas de carga; ese retraso no basta para que Render se duerma. El monitor solo usa el `GITHUB_TOKEN` del workflow, con permiso `issues: write`.

### Solo desde `main`

La programación y el lanzamiento a mano corren solo desde la rama por defecto (`main`). El monitor empieza a funcionar cuando `staging` se fusiona en `main`.

### Lanzarlo a mano

En GitHub, **Actions > Monitor > Run workflow**, sobre `main`. Sin entradas, comprueba las tres URL de siempre. Las entradas `api_url`, `web_url` y `app_url` sustituyen cada URL solo en esa ejecución; la programada usa siempre las de siempre.

Para probar la apertura y el cierre de la issue:

1. Lanzarlo con una URL rota, por ejemplo `api_url` = `https://clipito-lite-api.onrender.com/no-existe`. Tras los dos intentos, se abre la issue `Caída`.
2. Lanzarlo otra vez sin entradas. Las tres URL responden y la issue se comenta y se cierra.

Desde el terminal: `gh workflow run monitor.yml -f api_url=https://clipito-lite-api.onrender.com/no-existe` y, después, `gh workflow run monitor.yml`.

### Reactivarlo

GitHub desactiva los workflows programados de un repositorio público tras 60 días sin actividad en el repositorio. Para reactivarlo: **Actions > Monitor > Enable workflow**, o `gh workflow enable monitor.yml`. Después, lanzarlo una vez a mano para comprobar que corre.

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

La API lleva además su propio contador del gasto del mes, en memoria, con el tope de `ASK_MONTHLY_BUDGET_USD` (10 por defecto; un valor que no es un número mayor que 0 deja el de defecto y lo avisa en el log). El contador se pone a cero al reiniciar el servicio, así que el tope real sigue siendo el límite del workspace. Las peticiones con la clave propia de la persona no cuentan para este presupuesto.

Con el presupuesto agotado, por el contador o porque Anthropic responde que no hay crédito o que se alcanzó el límite de gasto, la API responde 429 con `"error": "budget_exhausted"`. La caja dice entonces que la IA de la demo está en pausa y ofrece usar la clave propia.

Cada llamada a Anthropic espera como mucho 15 segundos y el SDK la reintenta una vez ante un fallo pasajero (conexión, tiempo agotado, 408, 409, 429, 5xx o 529). Si el último intento acaba en 429, la API mira la cabecera `retry-after`: con ella es un límite de velocidad y la API responde 502; sin ella cuenta como presupuesto agotado y responde 429 con `"error": "budget_exhausted"`.

## Desplegar

**Blueprint de Render.** [`render.yaml`](../render.yaml) declara todo lo que corre en Render, en un solo workspace y en Fráncfort: dos servicios web gratis, la API `clipito-lite-api` y el conversor `clipito-lite-gotenberg`, y la base `clipito-lite-db`. Los dos servicios comparten las 750 horas gratis al mes del workspace: con el monitor solo de día, la API gasta unas 500 y deja unas 250 al conversor (ver «Si el conversor duerme o falla»). La Postgres gratis tiene 1 GB, es la única gratis del workspace y caduca 30 días después de crearse, con 14 días de gracia antes de que Render la borre (ver «Base de los envíos»). Render genera tres valores con `generateValue`: en la API, `SIGN_STORE_KEY`, de la que la API deriva con HKDF la clave que cifra los envíos, y `METRICS_TOKEN`, y en el conversor, `GOTENBERG_API_BASIC_AUTH_PASSWORD`. Y da a la API otros dos: `DATABASE_URL`, tomada de la base, y `GOTENBERG_PASSWORD`, copiada del conversor. Nadie escribe ninguno de los cinco.

**API en Render.** Render despliega solo cada push a la rama enlazada (`staging`). Para desplegar a mano, en el servicio, **Manual Deploy > Deploy latest commit**. Al terminar, `https://clipito-lite-api.onrender.com/healthz` devuelve `{"status":"ok"}`.

**Métricas y documentación de la API.** El Blueprint genera `METRICS_TOKEN` (`generateValue: true`) al sincronizarlo. Con ese token definido, `/metrics` pide la cabecera `Authorization: Bearer <METRICS_TOKEN>`; sin esa cabecera o con otro token responde 401. Sin `METRICS_TOKEN` (local, Docker Compose y tests), `/metrics` queda abierta. Para leerla, se copia el valor de **clipito-lite-api > Environment** y se llama `curl -H "Authorization: Bearer <METRICS_TOKEN>" https://clipito-lite-api.onrender.com/metrics`. En producción nadie llama a `/metrics`: el monitor usa `/healthz`. `/docs`, `/redoc` y `/openapi.json` no existen en Render, porque `render.yaml` no declara `API_DOCS`; solo se activan en local, con `API_DOCS=true` de `.env.example`.

**Base de los envíos.** [`render.yaml`](../render.yaml) declara la base `clipito-lite-db` (Postgres gratis de Render, Fráncfort) y da a la API `DATABASE_URL`, tomada de la base con `fromDatabase`, y `SIGN_STORE_KEY`, que Render genera (`generateValue: true`). Las crea el Blueprint al sincronizarlo: **Blueprints > clipito-lite > Manual sync**, o su despliegue automático cuando cambia `render.yaml` en la rama enlazada. Ninguna de las dos se escribe a mano. La tabla `sign_requests` se crea sola con la primera petición.

**Web en Netlify.** Con la [Netlify CLI](https://docs.netlify.com/cli/get-started/), desde la raíz del repositorio:

```sh
cd web
VITE_API_URL=https://clipito-lite-api.onrender.com npm run build
cd ..
netlify deploy --prod --no-build --dir web/dist --site clipito-lite-demo
```

Vite mete `VITE_API_URL` (y `VITE_SENTRY_DSN`, si se usa) en el build: sin ella, la caja de peticiones no llega a la API. `--no-build` publica `web/dist` tal cual, sin que Netlify vuelva a construir.

### Conversor en Render

El servicio `clipito-lite-gotenberg` convierte a PDF los documentos que recibe `/api/convert`. Está declarado en [`render.yaml`](../render.yaml), en el mismo Blueprint y el mismo workspace que `clipito-lite-api`, con el que comparte las 750 horas gratis del mes (ver «Si el conversor duerme o falla»). Cada push a `staging`, la rama del Blueprint, sincroniza el Blueprint: Render crea el conversor si no existe y pone las tres variables `GOTENBERG_*` de la API, sin pasos en el panel ni valores escritos a mano. Render descarga la imagen fijada, sin construir nada desde el repositorio.

Lo que declara `render.yaml` para el conversor:

| Ajuste | Valor |
|---|---|
| Nombre | `clipito-lite-gotenberg` |
| Origen | Imagen ya construida (`runtime: image`): `docker.io/gotenberg/gotenberg:8.15.3`, la misma versión que `docker-compose.yml` |
| Plan y región | Free, Frankfurt |
| Puerto | Variable `PORT` = `3000`, el puerto en el que escucha Gotenberg |
| Docker Command | `gotenberg --api-enable-basic-auth --chromium-disable-routes=true`: pide autenticación básica en todas las rutas salvo `/health` y apaga las rutas de Chromium, que la API no usa |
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

**Cambiar de versión.** Se cambia la etiqueta de la imagen en `docker-compose.yml` y, a la vez, en `image.url` de `render.yaml`. Con el push a `staging`, Render sincroniza el Blueprint y despliega la nueva.

## Volver atrás

**API en Render.** En **Deploys**, elegir el último deploy bueno y pulsar **Rollback**. Desde el panel, el rollback desactiva los deploys automáticos, para que el siguiente push no vuelva a meter el fallo. Con el fallo corregido, se reactivan en **Settings** del servicio. Otra vía: **Manual Deploy > Deploy a specific commit**, que también los desactiva. El conversor se vuelve atrás igual, en **Deploys** de `clipito-lite-gotenberg`.

**Web en Netlify.** En **Deploys** del sitio `clipito-lite-demo`, abrir el último deploy bueno y pulsar **Publish deploy**. Netlify lo sirve al momento, sin construir. Otra vía: construir y desplegar con la CLI desde el commit bueno, como en «Desplegar».

## Copias y recuperación

### Qué hay que respaldar

- **Datos de usuarios:** no hay base de datos de usuarios. Los archivos y *Tus datos* viven en el navegador de cada persona. Los recuentos diarios de peticiones, de envíos y de conversiones viven en la memoria de la API y empiezan de cero cuando se reinicia. Los documentos que se convierten no se guardan.
- **Envíos a firmar:** viven cifrados en `clipito-lite-db` y se borran a los 30 días del envío si nadie responde, o 7 días después de la respuesta: como mucho, unos 37 días. No se respaldan (ver «Base de los envíos»).
- **Código y configuración:** todo está en GitHub: la API, la web, [`render.yaml`](../render.yaml) (la API, el conversor y la base), [`netlify.toml`](../netlify.toml) y los workflows de [`.github/workflows/`](../.github/workflows/). No hace falta otra copia.
- **Variables y secretos:** viven en Render, Netlify y los secretos de Actions, no en el repositorio. Se apuntan dónde está cada uno (tabla de abajo) y se regeneran si se pierden; no se copian a ningún sitio.
- **Langfuse:** las trazas se borran a los 30 días; la exportación semanal guarda una copia de los metadatos durante 23 días (ver «Exportación semanal de Langfuse»).
- **Errores:** Sentry los guarda 30 días y no se respaldan.

### Variables y secretos

| Variable | Dónde vive | Cómo se recupera |
|---|---|---|
| `ANTHROPIC_API_KEY` | Render (secreto) | Crear una clave nueva en el workspace de Clipito Lite de la Claude Console, revocar la anterior y pegarla en Render |
| `ANTHROPIC_MODEL`, `ASK_LIMIT_PER_IP`, `CONVERT_LIMIT_PER_IP` y `PORT` de la API | `render.yaml` | Están en el repositorio |
| `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` | Render y secretos de Actions (`ai-usage.yml`, `langfuse-export.yml`) | Crear un par nuevo en los ajustes del proyecto de Langfuse, borrar el anterior y pegarlo en los dos sitios |
| `LANGFUSE_HOST` | Render y secretos de Actions | Es la dirección de Langfuse Cloud en la UE, la misma de `.env.example` |
| `SENTRY_DSN` | Render | El DSN del proyecto `api` en los ajustes de Sentry |
| `VITE_SENTRY_DSN` | Netlify | El DSN del proyecto `web` en los ajustes de Sentry |
| `VITE_API_URL` | Netlify | La URL del servicio en Render |
| `ALLOWED_ORIGINS` | Render | `https://lite.clipito.app` y la URL `*.netlify.app` del sitio, separadas por comas |
| `GOTENBERG_API_BASIC_AUTH_USERNAME` y `GOTENBERG_USERNAME` | `render.yaml`, en el conversor y en la API | Están en el repositorio; si cambia el usuario, se cambia en los dos a la vez |
| `GOTENBERG_API_BASIC_AUTH_PASSWORD` | Render, servicio `clipito-lite-gotenberg` (secreto que genera Render con `generateValue`) | No se recupera: Render genera otra al volver a crear el servicio. Para cambiarla, se borra en **Environment** del conversor y se sincroniza el Blueprint (push a `staging` o **Manual Sync** del Blueprint): Render genera una nueva |
| `GOTENBERG_PASSWORD` | Render, servicio `clipito-lite-api`, copiada de `GOTENBERG_API_BASIC_AUTH_PASSWORD` con `fromService` | Cada sincronización del Blueprint la vuelve a copiar; nadie la escribe |
| `GOTENBERG_URL` | `render.yaml`, en la API | Está en el repositorio; si Render añade un sufijo al nombre del conversor, ver «Conversor en Render» |
| `TIMESTAMP_URL` | Opcional; no está en `render.yaml` ni en Render | Sin valor, la API usa la autoridad pública y gratuita de DigiCert, `http://timestamp.digicert.com`, como en `.env.example`. Se define en Render solo para cambiar de autoridad RFC 3161 |
| `GITHUB_TOKEN` | Actions | Lo crea GitHub en cada ejecución |
| `DATABASE_URL` | Render, desde `render.yaml` (`fromDatabase` de `clipito-lite-db`) | La pone el Blueprint al sincronizarlo |
| `SIGN_STORE_KEY` | Render, generada por el Blueprint (`generateValue: true`) | No se copia a ningún sitio. Si se borra o cambia, los envíos guardados dejan de poder leerse (ver «Base de los envíos») |
| `METRICS_TOKEN` | Render, generada por el Blueprint (`generateValue: true`) | No se copia a ningún sitio; se lee en el panel de Render para llamar a `/metrics` (ver «Métricas y documentación de la API») |
| `APP_ENV` | Opcional; no está en `render.yaml` ni en Render | En Render no hace falta: la API sabe que está en producción porque Render pone `RENDER`. Fuera de Render, `APP_ENV=production` hace lo mismo (ver «Base de los envíos») |

El resto de variables de `.env.example` no se definen en Render. `ASK_MODEL` tampoco: activa el modelo simulado y es solo para la [prueba de carga](load-test.md). Sin `SIGN_LIMIT_PER_CLIENT`, la API admite 20 envíos y firmas por móvil al día por id anónimo y por IP.

### Base de los envíos

- **Caducidad:** la Postgres gratis de Render caduca 30 días después de crearse. Render avisa por correo; tras caducar hay 14 días para pasarla a un plan de pago, y después Render la borra con sus datos. Para seguir gratis, borrar la base caducada y sincronizar el Blueprint: crea otra y vuelve a dar `DATABASE_URL` al servicio. Los envíos pendientes se pierden y quien esperaba una firma tiene que enviar de nuevo.
- **Límites del plan free:** 1 GB fijo, una sola Postgres gratis activa por workspace y sin copias de seguridad. Render puede reiniciarla o pararla por mantenimiento en cualquier momento.
- **Si cambia `SIGN_STORE_KEY`:** lo guardado con la clave anterior deja de poder abrirse. Las rutas de esos envíos responden 502 hasta que caducan, en unos 37 días como mucho; los nuevos funcionan con la clave nueva.
- **Borrado de lo vencido:** la API borra los envíos y las firmas por móvil vencidos al arrancar, en cada creación y lectura de `/api/sign-requests` y, como mucho una vez por hora, en segundo plano tras una llamada a `/healthz`. El monitor llama a `/healthz` de 06:00 a 21:50 UTC (ver «Monitor»), así que de noche lo vencido puede esperar a la primera petición. La limpieza no retrasa la respuesta, y un fallo del almacén se registra en el log sin cambiar el 200 de `/healthz`.
- **Si falta `DATABASE_URL` en producción:** la API está en producción si existe `RENDER` o si `APP_ENV=production`. Sin `DATABASE_URL`, arranca igual (la caja de peticiones, la conversión y el sello siguen), registra el error en el log, manda un evento a Sentry y `/api/sign-requests` responde 503 `not_configured` sin guardar nada en memoria. Se arregla sincronizando el Blueprint, que vuelve a dar `DATABASE_URL` al servicio.
- **Si falta `SIGN_STORE_KEY`:** con `DATABASE_URL` y sin clave, `/api/sign-requests` y `DELETE /api/me` responden 502 sin guardar ni borrar nada, y el log de Render dice que falta la clave, sin su valor. Se arregla sincronizando el Blueprint.

### Volver a desplegar desde cero

Si se pierde un servicio de Render o el sitio de Netlify, se vuelven a crear desde el repositorio. Tiempo: a medir. Se cronometra el primer redespliegue desde cero, con los pasos de abajo en su orden, y el resultado se anota en este párrafo con su fecha.

1. **API, conversor y base:** crear el Blueprint en Render desde `render.yaml`, que crea los dos servicios, la base `clipito-lite-db`, `DATABASE_URL` y `SIGN_STORE_KEY`, y rellenar los secretos de la API marcados `sync: false`, como en «Deploy» del [README](../README.md#deploy). Comprobar que `/healthz` devuelve `{"status":"ok"}`.
2. **Conversor:** lo crea el mismo Blueprint, con una contraseña nueva que Render genera y copia en la API; no se escribe ningún valor. Se comprueba como en «Conversor en Render».
3. **Web:** crear el sitio en Netlify desde el repositorio, definir `VITE_API_URL` (y `VITE_SENTRY_DSN`, si se usa) y apuntar el dominio `lite.clipito.app`, como en «Deploy» del README. Otra vía: construir y publicar con la CLI, como en «Desplegar».
4. **Si cambia la URL de la API:** ponerla en `VITE_API_URL` de Netlify y volver a construir la web, en `connect-src` de `netlify.toml` (ver «Ajustar la CSP») y en la URL de la API de `.github/workflows/monitor.yml`.
5. **Si cambia la URL de la web:** ponerla en `ALLOWED_ORIGINS` de Render y en las dos URL de la web de `.github/workflows/monitor.yml`.
6. **Actions:** comprobar que están los secretos `LANGFUSE_*` y que el monitor y la exportación están activos (ver «Reactivarlo»). Lanzar el monitor una vez a mano y comprobar que termina en verde.

## Si falla la caja de peticiones

Al abrir `/app/`, la web llama a `/healthz` en segundo plano para despertar la API. Si una petición tarda más de 4 segundos y ni `/healthz` ni otra petición han confirmado todavía que la API responde, la caja cambia los puntos de espera por «Despertando…».

Si una petición no llega a la API (fallo de red, intento cortado o 502, 503 o 504 sin respuesta de la API), la caja muestra «Despertando…» y la reintenta con esperas de 2, 4, 8 y 16 segundos durante 60 segundos como mucho. Cada intento se corta a los 40 segundos.

Si la API no responde en esos 60 segundos, la caja dice que el asistente no está disponible y que se pruebe en un rato. La web no descuenta ese intento de las peticiones del día.

Por orden:

1. **API viva:** `https://clipito-lite-api.onrender.com/healthz` devuelve `{"status":"ok"}`. Si tarda un minuto, Render estaba dormido; si falla, los **Logs** del servicio en Render dicen por qué.
2. **Errores:** el proyecto `api` de Sentry, y el `web` si el fallo es del navegador.
3. **Trazas:** Langfuse, proyecto de Clipito Lite, **Tracing**: si la petición llegó, qué guardrail la paró, qué devolvió Haiku y cuánto tardó. La puntuación `user_feedback` de la traza es 0 si la persona marcó la respuesta con 👎 y 1 si la marcó con 👍; cómo leer la tasa de 👍, en [model-card.md](model-card.md).
4. **Saldo de Anthropic:** el saldo y el límite del workspace en la Claude Console. Sin saldo, con el límite alcanzado o con el contador mensual agotado, la API devuelve 429 con `"error": "budget_exhausted"`; ver «Gasto de Anthropic». Un 502 indica otro fallo de Haiku.
5. **Límites diarios:** 10 peticiones por persona, 10 por IP y 500 por app al día. Una clase que comparte una wifi sale por una sola IP: para ese día, sube `ASK_LIMIT_PER_IP` en `render.yaml` (por ejemplo, a 300) y vuelve a 10 después; un cambio solo en el panel de Render puede volver al valor de `render.yaml` al sincronizar el Blueprint. El límite por persona sigue en 10, y las preguntas de después (`ASK_QUESTION_LIMIT`) también cuentan por IP. Las conversiones son 20 al día por persona y 20 por IP: ese día sube también `CONVERT_LIMIT_PER_IP` en `render.yaml` y vuelve a 20 después. Pasadas las 10, una persona sigue con hasta 20 preguntas más (`ASK_QUESTION_LIMIT`), y una petición de acciones recibe 429 con `"error": "actions_limit_reached"`. Con las preguntas agotadas o el límite de la app alcanzado, la API devuelve 429 con `"error": "limit_reached"`.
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
- **Horas gratis:** Render da 750 horas al mes por workspace, y la API y el conversor comparten las del suyo. Con el monitor de 06:00 a 21:50 UTC, la API está despierta unas 16 horas al día, como mucho unas 500 al mes. Al conversor le quedan unas 250, unas 1.000 conversiones tras una pausa a 15 minutos despierto cada una. Cada visita o conversión de noche despierta un servicio al menos 15 minutos y resta de esas horas. Si se acaban, Render suspende hasta el mes siguiente todos los servicios gratis del workspace, la API incluida, y el monitor lo ve como una caída de la API. El consumo se mira en las *Free instance hours* del workspace.
- **De noche:** de 22:00 a 05:59 UTC la API también se duerme. Una conversión de noche puede tener que despertar la API y el conversor; si pasan los 120 segundos de la web, dice que el conversor no responde y que se pruebe en un minuto.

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
