# Operación

Cómo se vigila Clipito Lite en producción, qué alertas hay que crear y cómo se despliega, se vuelve atrás y se atiende una caída. La web está en Netlify (sitio `clipito-lite-demo`, dominio `lite.clipito.app`) y la API en Render (`https://clipito-lite-api.onrender.com`).

## Monitor

[`.github/workflows/monitor.yml`](../.github/workflows/monitor.yml) comprueba cada 10 minutos tres URL:

- `https://clipito-lite-api.onrender.com/healthz`: bien si responde 200 y el cuerpo trae `"status":"ok"`.
- `https://lite.clipito.app`: bien si responde 200 tras seguir las redirecciones.
- `https://lite.clipito.app/app/`: igual.

Cada intento espera hasta 60 segundos, lo que cubre el minuto que tarda Render en despertar. Si un intento falla (código distinto de 200, error de red, DNS o TLS), el monitor espera 20 segundos y lo repite. Una URL está caída solo si fallan los dos intentos. El job tiene un límite de 9 minutos y dos ejecuciones no se solapan.

Con alguna URL caída, el monitor abre una issue con el título `Caída` o comenta en la que ya está abierta. Cuando las tres URL vuelven a estar bien, comenta que el servicio ha vuelto y la cierra. La issue y los comentarios llevan la URL, el código o el error, la hora y el enlace a la ejecución. El resumen de cada ejecución en Actions trae la tabla de URL, estado, código e intentos, y lo que ha hecho con la issue.

Una llamada cada 10 minutos mantiene despierta la API, que en el plan gratis de Render se duerme tras 15 minutos sin tráfico. GitHub puede retrasar unos minutos las ejecuciones programadas en horas de carga; ese retraso no basta para que Render se duerma. El monitor solo usa el `GITHUB_TOKEN` del workflow, con permiso `issues: write`.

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

## Cabeceras de la web

[`netlify.toml`](../netlify.toml) añade a todas las rutas (`/*`) cinco cabeceras:

| Cabecera | Qué hace |
|---|---|
| `Content-Security-Policy` | Limita lo que carga la web al propio origen, la API de Render, la ingesta de Sentry en la UE (`*.ingest.de.sentry.io`), Google Fonts, el worker de pdf.js y las URL `blob:` y `data:`. `script-src` admite `'wasm-unsafe-eval'` para compilar el WebAssembly del OCR. Prohíbe meter la web en un marco (`frame-ancestors 'none'`) y los objetos incrustados |
| `Strict-Transport-Security` | Solo HTTPS durante un año, también en los subdominios |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | Niega cámara, micrófono, geolocalización, pago y USB; deja escribir en el portapapeles al propio origen, porque la app copia el enlace de firma |

### Ajustar la CSP

Si la web empieza a cargar algo de otro origen (otra URL de la API, un DSN de Sentry de otra región, otra fuente), la CSP lo bloquea y la consola del navegador muestra un error de *Content Security Policy*. Para admitirlo:

1. Añadir el origen a la directiva que toca en `netlify.toml`: `connect-src` para llamadas `fetch`, `style-src` para hojas de estilo, `font-src` para fuentes, `img-src` para imágenes.
2. Construir la web y abrirla servida con las cabeceras de `netlify.toml`, por ejemplo en un deploy de borrador de Netlify (`netlify deploy` sin `--prod`, que da una URL propia). Recorrer la landing y la app: abrir un PDF y una foto (la foto pasa por el OCR), rellenarlo, firmarlo, descargarlo y usar la caja de peticiones, sin errores de CSP en la consola.
3. `npm test` en `web/` comprueba que las cabeceras siguen declaradas y que las redirecciones de `/app` no cambian.

`script-src` no lleva nunca `'unsafe-eval'` ni `'unsafe-inline'`. Lleva `'wasm-unsafe-eval'` porque el OCR (tesseract.js) compila WebAssembly; esa fuente no permite `eval` de JavaScript. `'unsafe-inline'` va solo en `style-src`, porque la interfaz pinta atributos `style`.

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

**API en Render.** Render despliega solo cada push a la rama enlazada (`staging`). Para desplegar a mano, en el servicio, **Manual Deploy > Deploy latest commit**. Al terminar, `https://clipito-lite-api.onrender.com/healthz` devuelve `{"status":"ok"}`.

**Web en Netlify.** Con la [Netlify CLI](https://docs.netlify.com/cli/get-started/), desde la raíz del repositorio:

```sh
cd web
VITE_API_URL=https://clipito-lite-api.onrender.com npm run build
cd ..
netlify deploy --prod --no-build --dir web/dist --site clipito-lite-demo
```

Vite mete `VITE_API_URL` (y `VITE_SENTRY_DSN`, si se usa) en el build: sin ella, la caja de peticiones no llega a la API. `--no-build` publica `web/dist` tal cual, sin que Netlify vuelva a construir.

## Volver atrás

**API en Render.** En **Deploys**, elegir el último deploy bueno y pulsar **Rollback**. Desde el panel, el rollback desactiva los deploys automáticos, para que el siguiente push no vuelva a meter el fallo. Con el fallo corregido, se reactivan en **Settings** del servicio. Otra vía: **Manual Deploy > Deploy a specific commit**, que también los desactiva.

**Web en Netlify.** En **Deploys** del sitio `clipito-lite-demo`, abrir el último deploy bueno y pulsar **Publish deploy**. Netlify lo sirve al momento, sin construir. Otra vía: construir y desplegar con la CLI desde el commit bueno, como en «Desplegar».

## Si falla la caja de peticiones

Al abrir `/app/`, la web llama a `/healthz` en segundo plano para despertar la API. Si una petición tarda más de 4 segundos y ni `/healthz` ni otra petición han confirmado todavía que la API responde, la caja cambia los puntos de espera por «Despertando…».

Si una petición no llega a la API (fallo de red, intento cortado o 502, 503 o 504 sin respuesta de la API), la caja muestra «Despertando…» y la reintenta con esperas de 2, 4, 8 y 16 segundos durante 60 segundos como mucho. Cada intento se corta a los 40 segundos.

Si la API no responde en esos 60 segundos, la caja dice que el asistente no está disponible y que se pruebe en un rato. La web no descuenta ese intento de las peticiones del día.

Por orden:

1. **API viva:** `https://clipito-lite-api.onrender.com/healthz` devuelve `{"status":"ok"}`. Si tarda un minuto, Render estaba dormido; si falla, los **Logs** del servicio en Render dicen por qué.
2. **Errores:** el proyecto `api` de Sentry, y el `web` si el fallo es del navegador.
3. **Trazas:** Langfuse, proyecto de Clipito Lite, **Tracing**: si la petición llegó, qué guardrail la paró, qué devolvió Haiku y cuánto tardó. La puntuación `user_feedback` de la traza es 0 si la persona marcó la respuesta con 👎 y 1 si la marcó con 👍; cómo leer la tasa de 👍, en [model-card.md](model-card.md).
4. **Saldo de Anthropic:** el saldo y el límite del workspace en la Claude Console. Sin saldo, con el límite alcanzado o con el contador mensual agotado, la API devuelve 429 con `"error": "budget_exhausted"`; ver «Gasto de Anthropic». Un 502 indica otro fallo de Haiku.
5. **Límites diarios:** 10 peticiones por persona y 500 por app al día. Pasados, la API devuelve 429 con `"error": "limit_reached"`.
6. **Origen permitido:** `ALLOWED_ORIGINS` en Render tiene que incluir el origen desde el que se abre la web (`https://lite.clipito.app` y la URL `*.netlify.app`). Si falta, el navegador bloquea la respuesta por CORS.
7. **CSP:** la consola del navegador. Un error de *Content Security Policy* en la llamada a la API indica que `connect-src` no admite su origen; ver «Ajustar la CSP».

## Si llega una issue `Caída`

1. Abrir el enlace a la ejecución: el resumen dice qué URL fallan y con qué código o error.
2. Si falla la API, seguir «Si falla la caja de peticiones» desde el paso 1. Si falla la web, mirar el último deploy en Netlify y si el dominio responde.
3. Si el fallo viene de un despliegue, volver atrás (ver «Volver atrás»).
4. No hace falta cerrar la issue: el monitor la cierra cuando las tres URL vuelven a estar bien. Si alguien la cierra a mano y el servicio sigue caído, la ejecución siguiente abre otra.
