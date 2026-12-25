# clipito-lite

Guía para trabajar en este repositorio: documentos, flujo de trabajo e idioma.

## Documentos

- [README.md](README.md): qué es, funciones, tecnología y uso local.
- [PRD.md](PRD.md) y [PRD.es.md](PRD.es.md): problema, cliente, funciones, costes y riesgos. Si cambia uno, cambia el otro.
- [prototype.html](prototype.html): prototipo de referencia para la interfaz y el movimiento.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): mapa de capas de la API y de la web, y cómo se comprueban sus fronteras.
- [docs/operations.md](docs/operations.md): monitor, cabeceras de la web, alertas, despliegue, vuelta atrás y qué hacer ante una caída.
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md): licencias de lo que se distribuye. Se genera con `python scripts/third_party_notices.py` (entorno de la API con `pip-licenses`); regéneralo al cambiar dependencias.

## Comandos

Todo con Docker Compose (web, API, Ollama y Gotenberg), desde la raíz:

```sh
cp .env.example .env
docker compose up
```

La web queda en `http://localhost:5173`, con la landing en `/` (`web/index.html` y `web/landing/`), la app en `/app/` (`web/app/index.html`), la pantalla de quien firma en `/firmar/` (`web/firmar/index.html`), la de un documento enviado solo para ver en `/ver/` (`web/ver/index.html`) y las páginas legales en `/legal`, `/privacidad`, `/cookies` y `/condiciones` (`web/legal.html`, `web/privacidad.html`, `web/cookies.html` y `web/condiciones.html`); Vite las construye como ocho entradas y Netlify sirve las mismas rutas (`netlify.toml` añade las reglas de `/app/`, las redirecciones de `/firmar` a `/firmar/` y de `/ver` a `/ver/` y su `X-Robots-Tag`). La API queda en `http://localhost:8000/healthz`. El primer arranque descarga el modelo de Ollama y tarda más. Sin `DATABASE_URL`, la API guarda los envíos a firmar y los contadores de límites y gasto en memoria; con ella, en Postgres, los envíos cifrados con la clave que deriva de `SIGN_STORE_KEY` y los contadores con el id y la IP en HMAC (`api/counters/`). `SIGN_LIMIT_PER_CLIENT` cambia el límite diario de envíos (20). En producción (`RENDER`, que pone Render, o `APP_ENV=production`), `DATABASE_URL` es obligatoria: sin ella, `/api/sign-requests` responde 503 `not_configured`.

La web sola, sus tests y la comprobación de fronteras (`npm run deps`, con dependency-cruiser):

```sh
cd web
npm install
npm run dev
npm test
npm run deps
```

`npm run deps` necesita Node 24, el de `web/Dockerfile`; dependency-cruiser no admite Node 25.

La API sola, sus tests, el linter (`ruff`) y la comprobación de capas (`lint-imports`), desde la raíz, porque el código se importa como el paquete `api`:

```sh
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r api/requirements-dev.txt
python -m pytest api
ruff check api evals
lint-imports
uvicorn api.main:app --reload --port 8000
```

Los tests de la evaluación, desde la raíz y en el mismo entorno, porque `evals/run.py` importa de `api/`:

```sh
pip install -r evals/requirements.txt
python -m pytest evals
```

Cómo lanzar `evals/run.py` y la corrida real: [evals/README.md](evals/README.md).

Las pruebas de punta a punta, con Playwright en Chromium, Firefox, WebKit, un móvil Android y un iPhone (WebKit). El iPhone corre solo la firma en el móvil, la foto de un formulario en papel, la elección de varios elementos con una pulsación larga, la cabecera del documento durante una petición y la prueba cronometrada de abrir, rellenar y firmar, que deja su tiempo en el informe. La foto (`e2e/fixtures/formulario-foto.jpg`) se rehace con `node fixtures/make-form-photo.mjs` desde `e2e/`. Construyen `web/`, la sirven con `vite preview` en el puerto 4173 (`E2E_PORT` lo cambia) y falsean la API con `page.route`, así que no necesitan la API ni Ollama. Las comprobaciones de accesibilidad (axe) corren solo en Chromium. Antes, `npm install` en `web/`:

```sh
cd e2e
npm ci
npx playwright install --with-deps
npx playwright test
```

La corrida con contratos reales (`e2e/real/`) no va en el CI: se lanza con `python scripts/real_contracts.py --docs ../clipito-contracts`, que construye la web, arranca una API local con el modelo real y pasa cada PDF del manifiesto por los cinco navegadores. Cada uno se abre, se rellena respondiendo como una persona, se firma, se pregunta por él, se descarga y se envía a una segunda persona que firma desde su enlace. Deja capturas e informe por documento en `runs/`, junto al manifiesto, y el estado `real-contracts` en el commit. Sin él, `ci.yml` no publica un cambio en rellenar, firmar o enviar. Los documentos son de terceros y no van al repositorio.

El corpus de PDF difíciles (AcroForm, XFA, escaneado, foto, con contraseña, dañado, PDF/A, largo, girado, no latino, firmado y con actualizaciones incrementales) está en `docs/samples/corpus/`; lo genera `docs/samples/corpus/make_corpus.py`, que dice en su cabecera cómo lanzarlo. Lo prueban `web/src/corpus.test.js`, un test por tipo, y `e2e/tests/corpus.spec.js`, solo en Chromium.

Los documentos ficticios de anfitrión con huecos en celdas de tabla, en un cuadro con etiquetas y bajo títulos en negrita (`docs/samples/reserva-corta-ficticia` y `docs/samples/alquiler-temporada-ficticio`, en `.docx` y `.pdf`) los genera `docs/samples/make_tablas.py` con python-docx y los convierte Gotenberg; su cabecera dice cómo lanzarlo. Los prueban `web/src/pdf/blanks.test.js` y `e2e/tests/fill-table.spec.js`.

El CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) corre en cada pull request y en cada push a `staging` y `main`, con estos jobs: `web` (`npm test`, `npm run deps` y el build), `api` (`ruff check api evals scripts loadtest`, `lint-imports`, `python -m pytest api`, `python -m pytest evals`, `python -m pytest scripts` y `python -m pytest loadtest`), `e2e` (las pruebas de punta a punta; si fallan, sube el informe) y `docker` (`docker compose build web api`, sin publicar las imágenes; no es obligatorio para fusionar). El job `e2e` guarda los navegadores en la caché de GitHub según `e2e/package-lock.json`; solo los descarga cuando cambia la versión de Playwright. Una pull request pasa el CI antes de fusionarse. Dependabot ([.github/dependabot.yml](.github/dependabot.yml)) abre cada semana pull requests de actualización contra `staging` para npm, pip y GitHub Actions.

El informe de uso de IA (`docs/ai-usage.md`), desde la raíz y en el mismo entorno; lee las claves de Langfuse del `.env`:

```sh
pip install -r scripts/requirements.txt
python scripts/ai_usage_report.py
python -m pytest scripts
```

La comprobación de la API desplegada, desde la raíz y en el mismo entorno: `python scripts/prod_check.py` (`docs/operations.md`, «Comprobación de producción»).

La Action `.github/workflows/ai-usage.yml` lo regenera y abre una pull request contra `staging`. Se lanza a mano y necesita los secretos `LANGFUSE_PUBLIC_KEY` y `LANGFUSE_SECRET_KEY`; sin ellos termina con un aviso y sin cambios.

Una parte de la API es un subpaquete de `api/` que expone `router`, en su `__init__.py` o en `router.py`; `api/main.py` la incluye sola al arrancar y, si expone `warm_up` (hoy `api/ask/`), lo lanza en un hilo tras arrancar en producción. `api/counters/` no tiene router: guarda los límites diarios y el gasto del mes, y solo lo importa la infraestructura de cada módulo. `api/health/` sirve `GET /healthz/details`. `api/sign_requests/` (envíos a firmar, en capas como `api/ask/`) expone además `delete_sent_files`, que usa `api/me` solo por el paquete, y `purge_expired` y `purge_expired_if_due`, que `api/main.py` llama al arrancar y tras `/healthz`. `api/sign_requests/` incluye también el código opcional para firmar (`code_router.py`, `codes.py`; canales por SMS o correo solo con `RESEND_API_KEY`, `LLEIDA_USER` y `LLEIDA_KEY_SMS`, o `SMS_PROVIDER` y `SMS_KEY`) y guarda cifrado el historial de cada envío (eventos con hora UTC, IP y User-Agent); firmar exige `consent: true`. `api/timestamp/` expone además `seal_digest`, con el que `api/sign_requests/` sella el documento firmado sin pasar por el router de `api/timestamp/`. Cada acción de la web se registra con `register` de `web/src/actions.js` con un nombre de `shared/tools.json`; una acción sin registrar responde que aún no está disponible.

El código que lee, dibuja y escribe PDF reales va en `web/src/pdf/`; el que guarda archivos en IndexedDB, en `web/src/files/`; el de rellenar y *Tus datos*, en `web/src/fill/` (`fill/extract.js` reparte los datos pegados en el chat entre los huecos, por reglas y, para lo que no leen, `/api/fields/answer`); el de firmar y añadir elementos a la página, en `web/src/sign/`; el de la firma digital con certificado `.p12`/`.pfx`, en `web/src/certificate/`; el de abrir fotos y leer escaneos y fotos (OCR), en `web/src/ocr/`; el de animar la interfaz, en `web/src/motion/`, el de la ventana de descarga y el aviso «Descargado» con Abrir, en `web/src/download/`, y el de enviar (a firmar o solo para ver), la pestaña *Móvil* y las pantallas de `/firmar/` y `/ver/`, en `web/src/send/`. Desde fuera solo se importan `files/index.js`, `fill/index.js`, `ocr/index.js`; de `pdf/`, `index.js`, `view.js`, `strings.js` y `pdf.css`; de `sign/`, `index.js`, `strings.js` y `sign.css`; de `certificate/`, `index.js` y `strings.js`, y solo desde `prototype/app.js`; de `motion/`, `index.js` y `motion.css`, de `download/`, `index.js`, `strings.js` y `download.css`, y de `send/`, `index.js` y `send.css`, y solo desde `prototype/app.js`. `web/src/api-wake.js` guarda si la API ha respondido en la página y la despierta con una sola llamada a `/healthz`; no importa nada y lo usan `landing/landing.js`, `ask/`, `send/` y `pdf/`, nunca sus vistas. `web/src/status/` es la línea de estado de cada espera (qué pasa, progreso o brillo, una segunda línea a los 3 s y Cancelar si se puede parar); no importa nada y la usan `prototype/`, `ask/`, `certificate/` y `send/`; `download/` la recibe del prototipo (`preparing`). `send/signer-page.js` es la raíz de `/firmar/` y `send/share-page.js` la de `/ver/`; no los importa nadie, y son los únicos ficheros de `send/` que usan `files/` (`removeUnusedSources` de `files/index.js`). La excepción es `src/test-support/`, que importa `pdf/compat.js` para los tests. `sign/` usa `pdf/` y `files/` solo por su `index.js`, ni `pdf/` ni `files/` importan `sign/`, ni `motion/` ni `download/` importan nada de `web/src/` fuera de su carpeta, solo `pdf/` importa `ocr/`, que no importa otros módulos, y ningún otro módulo importa `send/`, que usa `pdf/` y `motion/` por su API pública. `npm run deps` lo comprueba.

Plan de construcción: [docs/build-plan.md](docs/build-plan.md).

## Cómo se trabaja

Team mode. Rama base `staging`. Una rama y una pull request por issue contra `staging`; las issues de una tanda de [docs/build-plan.md](docs/build-plan.md) se hacen a la vez, cada una en su worktree. Claude fusiona en `staging` con merge commit cuando pasan los tests; la persona fusiona `staging` en `main`. Commits en inglés, conventional commits. Spec, issue y PR en español.

Un job rojo del CI no se vuelve a lanzar sin saber por qué falló. Primero se abre la traza del informe `playwright-report-*` del job; si el fallo es de la app, se arregla con un test, y si es del test o de la máquina, se dice en el commit. Un test que pasa al segundo intento también se mira.

Cada push a `main` publica la web si el CI pasa (`docs/operations.md`, «Desplegar»).

## Reglas de producto

- Una acción principal cada vez; sin cuadrícula de herramientas.
- La interfaz sigue el prototipo: oscura, sencilla, con poco texto.
- Los archivos se editan en el navegador; solo se suben al enviarlos a firmar o, una vez y sin guardarlos, para convertir a PDF los que no lo son.
- La caja de peticiones no puede gastar más de 10 $ en total: lo acotan las 500 peticiones al día de la app, el presupuesto de 10 $ al mes y el saldo prepago de 10 $. Por persona son 50 al día, el límite de esta demo; en un producto real, más uso vendría de una suscripción (Clipito Plus) o de la clave de Anthropic propia.

## Idioma

Interfaz en español e inglés. Documentación del repositorio en español, salvo README y PRD.md en inglés. Respuestas en español. Prosa declarativa y concreta.
