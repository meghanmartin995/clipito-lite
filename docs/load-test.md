# Prueba de carga

La prueba de carga mide cuánto aguanta la API de Clipito Lite con varias personas usando la caja de peticiones a la vez. Usa un modelo simulado, así que mide el trabajo propio de la API (guardrails, validación de la salida, límites diarios, métricas y traza) sin el tiempo de respuesta de la IA y sin gastar.

El modelo simulado se activa con `ASK_MODEL=fake` (`api/ask/infrastructure/fake_model.py`). No abre ninguna conexión de red y devuelve siempre las mismas dos acciones, rellenar y firmar, con 0 tokens y coste 0. La API escribe un aviso en el log con la primera petición a `POST /api/ask`, al crear el modelo; no al arrancar. En producción `ASK_MODEL` no se define.

## Arrancar la API simulada

**Con Docker**, desde la raíz:

```sh
docker compose -f loadtest/compose.yml up --build
```

[`loadtest/compose.yml`](../loadtest/compose.yml) arranca solo la API en `http://localhost:8000`, sin Ollama ni Gotenberg, sin `env_file` y sin claves de Anthropic ni de Langfuse. Pone `ASK_MODEL=fake`, sube a 1 000 000 los tres límites diarios para que la carga no choque con ellos y apunta `OLLAMA_URL` a un puerto cerrado, así que el filtro de tema usa solo reglas, como en producción.

**Sin Docker**, desde la raíz y en el entorno de la API de `AGENTS.md`, con las mismas variables:

```sh
ASK_MODEL=fake \
ASK_LIMIT_PER_CLIENT=1000000 ASK_LIMIT_PER_IP=1000000 ASK_LIMIT_APP=1000000 \
OLLAMA_URL=http://127.0.0.1:1 \
uvicorn api.main:app --port 8000
```

La API no lee el `.env`: solo usa las variables del terminal. Si en ese terminal están `LANGFUSE_PUBLIC_KEY` y `LANGFUSE_SECRET_KEY`, cada petición de la prueba deja una traza en Langfuse; para no llenarlo, se lanza en un terminal sin ellas.

## Lanzar la prueba

En el mismo entorno, desde la raíz y con la API ya arrancada:

```sh
pip install -r loadtest/requirements.txt
python loadtest/run.py --output loadtest/results/AAAA-MM-DD.json
```

Cada usuario simulado envía en bucle la misma petición de rellenar un documento de una página, con su propio `X-Client-Id`, hasta que acaba el tiempo.

| Opción | Por defecto | Qué hace |
|---|---|---|
| `--url` | `http://localhost:8000` | API contra la que se lanza. Solo admite `localhost`, `127.0.0.1` o `::1` |
| `--users` | 10 | Usuarios simultáneos |
| `--duration` | 60 | Segundos de carga |
| `--output` | — | Ruta del JSON con el resumen |
| `--max-p95-ms` | 2000 | p95 máximo del objetivo, en milisegundos |
| `--max-error-rate` | 0 | Tasa de error máxima del objetivo |

Al terminar, imprime una tabla Markdown con la fecha, los usuarios, la duración, las peticiones, las peticiones por segundo, p50, p95 y los errores. El JSON lleva además la URL, la hora de inicio, la tasa de error y el recuento por código. Un error es una respuesta distinta de 200 o un error de red, que se cuenta con el código `network` y no para la corrida.

| Código de salida | Significado |
|---|---|
| 0 | Se cumple el objetivo |
| 1 | No se cumple |
| 2 | Argumentos no válidos o API no preparada |

Antes de cargar, el script comprueba que la API está preparada y sale con 2 y la causa si no lo está: la URL no es local, `--users` o `--duration` son menores que 1, `/healthz` no responde 200, la primera petición responde 429 (los límites diarios siguen bajos: hay que subir `ASK_LIMIT_PER_CLIENT`, `ASK_LIMIT_PER_IP` y `ASK_LIMIT_APP`) o la API no responde con las acciones del modelo simulado.

Los tests del script, sin API: `python -m pytest loadtest`.

## Objetivo

Con 10 usuarios durante 60 segundos, ningún error y un p95 de 2000 ms como mucho.

Es razonable para la demo: la app admite 500 peticiones al día en total, y 10 personas pidiendo a la vez y sin pausa es mucha más carga de la que llega. Como el modelo simulado responde al momento, el tiempo medido es el que la API añade por su cuenta; si pasara de 2 segundos, la espera se notaría antes de llamar a la IA.

## Resultados

Cada corrida con los valores por defecto se guarda en [`loadtest/results/`](../loadtest/results/), con la fecha como nombre.

| Fecha | Cómo se lanzó | Usuarios | Duración (s) | Peticiones | RPS | p50 (ms) | p95 (ms) | Errores |
|---|---|---|---|---|---|---|---|---|
| 2026-12-14 | `uvicorn` | 10 | 60 | 12 680 | 211,3 | 44,0 | 72,5 | 0 |

La corrida cumple el objetivo: p95 de 72,5 ms frente a 2000 ms y ninguna respuesta distinta de 200. Las cifras dependen del ordenador en el que corre la API.

## Producción

La prueba no se lanza contra producción. El script rechaza cualquier URL que no sea local, y en producción la API usa Claude Haiku con su coste y los límites de 10 peticiones por persona y 500 por app al día.
