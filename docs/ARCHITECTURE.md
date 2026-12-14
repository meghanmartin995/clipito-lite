# Mapa de capas

Estas rutas son la única referencia válida para ubicar archivos. El proyecto tiene dos partes, la API (Python, FastAPI) y la web (JavaScript, Vite), y cada una tiene su mapa y su verificación de fronteras.

Este fichero recoge decisiones estables y transversales. Los detalles de cada tarea (nombres de operaciones, ficheros que toca, pasos de implementación) van en el plan de la tarea.

## API (`api/`)

### Mapa de capas

| Rol | Ruta o glob | Notas |
| --- | --- | --- |
| Presentación | `api/<módulo>/router.py` | Valida la forma con Pydantic, llama a un caso de uso y traduce errores a HTTP |
| Aplicación | `api/<módulo>/application.py` | Casos de uso y puertos (`Protocol`); solo en módulos de variante completa |
| Dominio | `api/<módulo>/domain.py` | Comandos, reglas y catálogo de errores; solo en módulos de variante completa |
| Infraestructura | `api/<módulo>/infrastructure/` | Adaptadores de los puertos (Anthropic, Langfuse, Prometheus, memoria) |
| Shared | Ninguna por ahora | |
| Platform | `api/metrics.py`, `api/sentry.py` | Registro de métricas y Sentry, comunes a todos los módulos |
| Raíz de composición | `api/main.py`, `api/<módulo>/wiring.py` | `main.py` crea la app, CORS y monta cada router; `wiring.py` crea las dependencias concretas del módulo |
| Pruebas | `api/tests/`, `api/<módulo>/tests/` | pytest |

### Módulos

- Cómo se reconoce un módulo: un subpaquete de `api/` que expone `router`, en su `__init__.py` o en `router.py`. `api/main.py` lo incluye solo al arrancar.
- API pública: el `router` y lo que el `__init__.py` del paquete exporta. Otro módulo no importa sus ficheros internos.

### Framework

| Ruta impuesta | Rol | Restricción |
| --- | --- | --- |
| `api/main.py` (`create_app`) | Raíz de composición | Crea la app, instala el middleware y monta routers; sin lógica de módulo |
| `router.py` con `APIRouter` | Presentación | Delgado: forma, un caso de uso y traducción a HTTP |
| `Depends(...)` de FastAPI | Presentación hacia raíz | El router obtiene el caso de uso de `wiring.py` (ver «Excepciones y decisiones») |

### Intensidad y organización

- Intensidad:
  - `api/ask`: completa
  - `api/guards`: ligera
  - `api/me`: ligera
- Organización: por módulo y capa.
- Nombres de archivo: `snake_case.py`.
- Unidades por archivo: varias unidades relacionadas por archivo de capa; un adaptador por archivo en `infrastructure/`.

### Estilo de los casos de uso

Clases con un método de intención (`AnswerAsk.answer`), con las dependencias inyectadas en el constructor.

### Errores de dominio

- Cómo se entregan: excepciones con `code`, `kind` y `message` estables (`AskError`).
- Dónde vive el catálogo: en el `domain.py` de cada módulo.
- `kind` además de VALIDATION, NOT_FOUND y CONFLICT: RATE_LIMITED.
- Fuera del dominio: el router traduce `kind` a HTTP (VALIDATION 422, NOT_FOUND 404, CONFLICT 409, RATE_LIMITED 429) con `{"detail": message}`. Un fallo técnico, como el del modelo, sale como 502 con un `detail` genérico. Logs, trazas y Sentry no llevan claves ni texto sin enmascarar.

### Verificación de fronteras

- Herramienta: import-linter, con los contratos de `.importlinter`.
- Comando: `lint-imports`, desde la raíz con el entorno de `api/requirements-dev.txt`.

## Web (`web/`)

### Mapa de capas

| Rol | Ruta o glob | Notas |
| --- | --- | --- |
| Presentación | `web/src/<módulo>/view.js` | DOM: pinta y lee la entrada; `index.js` la conecta con los servicios |
| Aplicación | `web/src/<módulo>/service.js` | Servicios de la variante ligera (aplicación y reglas juntas), sin DOM ni red |
| Dominio | Sin capa propia | Variante ligera |
| Infraestructura | `web/src/<módulo>/*-client.js`, `web/src/<módulo>/*-store.js`, `web/src/client-id.js` | Red (`fetch`) y almacenamiento del navegador |
| Shared | `web/src/actions.js` | Registro de acciones con los nombres de `shared/tools.json`; sin negocio |
| Platform | `web/src/sentry.js` | Sentry |
| Raíz de composición | `web/src/main.js`, `web/src/<módulo>/index.js`, `web/src/prototype/app.js` | `index.js` crea las dependencias del módulo y conecta la vista; `app.js` registra las acciones |
| Pruebas | `web/src/**/*.test.js` | Vitest con jsdom |

### Módulos

- Cómo se reconoce un módulo: una carpeta bajo `web/src/` con su `index.js`.
- API pública: lo que exporta su `index.js`. Los módulos se comunican con el registro de `web/src/actions.js` (`register` y `run`), no importándose entre sí.

### Framework

| Ruta impuesta | Rol | Restricción |
| --- | --- | --- |
| `web/index.html` | Presentación | Mismos ids que `prototype.html` |
| `web/vite.config.js` | Configuración | Variables `VITE_*` leídas con `import.meta.env` solo en la raíz de composición |

### Intensidad y organización

- Intensidad:
  - `web/src/<módulo>`: ligera. Las reglas de negocio de la caja (límites y guardrails) viven en la API; un módulo de la web pasa a completa con su primera regla propia.
- Organización: por módulo y capa.
- Nombres de archivo: `kebab-case.js`; los tests, junto al fichero, con `.test.js`.
- Unidades por archivo: varias funciones relacionadas por archivo.

### Estilo de los casos de uso

Funciones con un objeto de dependencias como parámetro.

### Errores de dominio

- Cómo se entregan: valores de resultado (`{ ok: false, reason, message }`), como `run` de `web/src/actions.js`.
- Dónde vive el catálogo: en el `service.js` de cada módulo; los motivos comunes del registro, en `web/src/actions.js`.
- `kind` además de VALIDATION, NOT_FOUND y CONFLICT: los motivos del registro (`not_available`, `invalid_input`).
- Fuera del dominio: la vista muestra el mensaje; una excepción inesperada va a Sentry (`captureError`) y la persona ve el aviso genérico.

### Verificación de fronteras

- Herramienta: dependency-cruiser, con su configuración en `web/.dependency-cruiser.cjs`.
- Comando: `npm run lint:deps`, desde `web/`. dependency-cruiser no arranca en Node 25: pide Node 22, 24 o 26 en adelante.

## Vocabulario de operaciones

Casos de uso, métodos, rutas y clientes de API se nombran con verbos del negocio, sin nombres genéricos de CRUD ni verbos del protocolo cuando el negocio tiene un término propio (R-EST-09). El término de cada operación se toma de las que ya existen en el código; uno nuevo se fija en el plan de su tarea, no aquí (R-EST-10). Las acciones de la web toman su nombre de `shared/tools.json`.

- Verbo de lectura: `find`.

## Excepciones y decisiones

| Fecha | Regla | Decisión | Motivo |
| --- | --- | --- | --- |
| 2026-12-14 | R-FLU-08, R-PRE-04 | `api/<módulo>/router.py` importa la fábrica de `wiring.py` para `Depends` | Es la inyección de FastAPI; las pruebas la sustituyen con `dependency_overrides` |
| 2026-12-14 | R-GEN-01, R-PRE-02 | `web/src/prototype/app.js` guarda en un cierre el estado, la vista y las acciones del prototipo | Viene del prototipo tal cual; cada módulo nuevo vive en su carpeta y se conecta con ganchos mínimos |
| 2026-12-14 | R-GEN-05 | La web usa la variante ligera sin preguntar | Los límites y los guardrails viven en la API |
