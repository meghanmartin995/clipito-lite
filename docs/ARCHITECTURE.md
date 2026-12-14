# Mapa de capas

Estas rutas son la única referencia válida para ubicar archivos. La plantilla se adapta al proyecto, nunca al revés.

Este fichero recoge decisiones estables y transversales del proyecto. Se escribe al crearlo y después solo cambia la parte afectada cuando una tarea cambia una de estas decisiones. Los detalles de cada tarea (nombres de operaciones, ficheros que toca, pasos de implementación) van en el plan de su issue.

El proyecto tiene dos partes con capas, la API (`api/`) y la web (`web/`), y dos carpetas fuera de ellas, `shared/` y `evals/`.

## Mapa de capas: API

| Rol | Ruta o glob | Notas |
| --- | --- | --- |
| Presentación | `api/<módulo>/router.py` | Un `APIRouter` por módulo; valida la forma con Pydantic y traduce los errores a HTTP |
| Aplicación | `api/<módulo>/application.py` | Casos de uso y puertos (`Protocol`); hoy solo en `api/ask/` |
| Dominio | `api/<módulo>/domain.py` | Reglas y errores de dominio; hoy solo en `api/ask/` |
| Infraestructura | `api/<módulo>/infrastructure/`, `api/me/langfuse.py` | Adaptadores de los puertos: Anthropic, Langfuse, guardrails, contadores, métricas |
| Shared | Ninguna todavía | |
| Platform | `api/metrics.py`, `api/sentry.py` | Métricas de Prometheus y Sentry de toda la API |
| Raíz de composición | `api/main.py`, `api/<módulo>/wiring.py` | `api/main.py` crea la app e incluye el `router` de cada módulo; `wiring.py` crea las dependencias concretas del módulo |
| Pruebas | `api/<módulo>/tests/`, `api/tests/` | pytest, junto al módulo que prueban |

## Mapa de capas: web

| Rol | Ruta o glob | Notas |
| --- | --- | --- |
| Presentación | `web/src/prototype/`, `web/src/styles.css`, `web/index.html` | La interfaz del prototipo |
| Aplicación | `web/src/actions.js` | Registro de las acciones de `shared/tools.json` |
| Dominio | Ninguna | Variante ligera |
| Infraestructura | Ninguna todavía | |
| Shared | Ninguna todavía | |
| Platform | `web/src/sentry.js` | |
| Raíz de composición | `web/src/main.js` | Arranca Sentry y la interfaz |
| Pruebas | `web/src/*.test.js` | Vitest, junto al código |

## Fuera de las capas

- `shared/tools.json`: contrato de datos con las acciones que la caja de peticiones puede pedir. Lo leen la web, la API y la evaluación.
- `evals/`: dataset y scripts de evaluación. Llaman a la API por HTTP y pueden importar de `api/` constantes y funciones puras (prompts, modelo, precios) para medir con lo mismo que usa la API; no importan routers ni `wiring.py`.

## Módulos

- Cómo se reconoce un módulo: en la API, un subpaquete de `api/` que expone `router`, en su `__init__.py` o en `router.py`; `api/main.py` lo incluye al arrancar. La web no tiene módulos.
- API pública: el `router` de cada módulo. `api/guards/` expone además `pii.mask`, `pii.unmask`, `topic.check` y `output.validate`. `api/ask/` usa `pii.mask`, `topic.check` y `output.validate` a través de su adaptador de infraestructura; `pii.unmask` no lo usa, porque la respuesta conserva enmascarados los datos que enmascara la API.

## Framework

| Ruta impuesta | Rol | Restricción |
| --- | --- | --- |
| `api/main.py` (FastAPI) | Raíz de composición | Crea la app, el CORS, las métricas y los routers; sin lógica de negocio |
| `api/<módulo>/router.py` (FastAPI) | Presentación | Delgado: valida la forma, llama a un caso de uso y traduce el resultado |
| `web/index.html`, `web/src/main.js` (Vite) | Raíz de composición | Solo arranque |

## Intensidad y organización

- Intensidad:
  - `api/ask`: completa (límites diarios y coste)
  - `api/guards`: ligera
  - `api/me`: ligera
  - `web`: ligera
- Organización: en la API, por módulo y capa (`api/<módulo>/<capa>`); en la web, solo por capa.
- Nombres de archivo: `snake_case.py` en la API; `camelCase.js` en la web, con las pruebas en `<nombre>.test.js`.
- Unidades por archivo: varias, agrupadas por capa.

## Estilo de los casos de uso

Clases con un método por intención (por ejemplo, `AnswerAsk.answer`), con sus dependencias inyectadas en el constructor desde `wiring.py`. El estilo es único en todos los módulos (R-PAR-08).

## Vocabulario de operaciones

Casos de uso, métodos, rutas y clientes de API se nombran con verbos del negocio, sin nombres genéricos de CRUD ni verbos del protocolo cuando el negocio tiene un término propio (R-EST-09). El término de cada operación se toma de las que ya existen en el código; uno nuevo se fija en el plan de su tarea, no aquí (R-EST-10).

- Verbo de lectura: `find`

## Errores de dominio

- Cómo se entregan (excepciones o valores de error): excepciones.
- Dónde vive el catálogo: en el `domain.py` de cada módulo, con fábricas por error (en `api/ask/domain.py`, `AskError` con `code`, `kind` y `message`).
- `kind` además de VALIDATION, NOT_FOUND y CONFLICT: `RATE_LIMITED`.
- Qué se hace fuera del dominio (protocolo, logs, trazabilidad): el router traduce cada `kind` a un código HTTP (VALIDATION 422, NOT_FOUND 404, CONFLICT 409, RATE_LIMITED 429). Un fallo de un servicio externo es un error técnico de aplicación (`ModelUnavailable`) que el router entrega como 502 con un mensaje genérico. Ninguna respuesta ni log lleva claves ni detalles internos.

Una sola forma en todos los módulos (R-ERR-05). Si no hay nada decidido, la natural del lenguaje.

## Verificación de fronteras

### API

- Herramienta: import-linter, configurado en `.importlinter` e instalado con `api/requirements-dev.txt`.
- Comando: `lint-imports`, desde la raíz.

### Web

- Herramienta: Por decidir. Causa: la web es el prototipo en un solo fichero (`web/src/prototype/app.js`) más el registro de acciones; las fronteras no se comprueban automáticamente hasta que tenga más de una capa con código. Candidata: dependency-cruiser.
- Comando: Por decidir.

**R-EST-06 (DEF)** El proyecto DEBERÍA verificar en integración continua las reglas R-GEN-04, R-DOM-01, R-PRE-04, R-SHR-01 y R-EST-02 con una herramienta automática de análisis de dependencias del ecosistema del proyecto, configurada con contratos de capas y de importaciones prohibidas sobre las rutas del mapa.

La herramienta la elige el proyecto según su stack. El agente anota aquí cómo se instala y qué comando la ejecuta.

## Excepciones y decisiones

Cualquier salto de un INV o desviación de un DEBERÍA se registra aquí.

| Fecha | Regla | Decisión | Motivo |
| --- | --- | --- | --- |
| 2026-12-14 | R-EST-06 | La web no tiene verificación automática de fronteras | Es el prototipo en un fichero; se añade cuando la web tenga capas con código |
| 2026-12-14 | R-GEN-05 | `api/guards` sigue en variante ligera aunque tiene reglas (patrones de tema, validación de la salida) | Lo usa `api/ask` como pieza técnica a través de su adaptador; pasa a completa si gana casos de uso propios |
