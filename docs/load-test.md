# Prueba de carga

La API de Clipito Lite tiene dos pruebas de carga y una sonda, y cada una responde a una pregunta distinta:

| Prueba | Qué mide | Qué no mide | Gasto |
|---|---|---|---|
| Simulada (`--model fake`, por defecto) | El trabajo propio de la API con varias personas a la vez: guardrails, validación de la salida, límites diarios, métricas y traza | El tiempo y el coste de la IA | 0 |
| Real (`--model real`) | La API con Claude Haiku 5.5 bajo carga: la latencia que ve la persona, los errores, los límites de Anthropic y el coste por petición | Render: corre contra una API local | Con tope, medido |
| Sonda (`--probe`) | La API desplegada en Render: el arranque en frío y la latencia en caliente | La carga: va dentro de los límites de producción | Unas pocas peticiones |

Las tres usan [`loadtest/run.py`](../loadtest/run.py), que habla con la API por HTTP y no lee ninguna clave.

## Resultados

### 16/12/2026, commit aa08d49

Sobre el código de `staging` con el prompt `v5`, la ruta de reglas ampliada de #151 y el documento en caché de #123. La API corrió en local, en un Mac, como en las corridas anteriores.

| Prueba | Usuarios | Duración (s) | Peticiones | RPS | p50 (ms) | p95 (ms) | p99 (ms) | Errores | 429 | Coste |
|---|---|---|---|---|---|---|---|---|---|---|
| Simulada | 10 | 60,0 | 11 016 | 183,6 | 50,7 | 79,9 | — | 0 | 0 | 0 $ |
| Real, Claude Haiku 5.5 | 5 | 60,2 | 1034 | 17,2 | 71,4 | 998,5 | 1106,6 | 0 | 0 | 0,031676 $ (0,0000306 $ por petición) |

Por dónde fueron las 1034 peticiones de la corrida real:

| Ruta | Peticiones | Parte | Coste |
|---|---|---|---|
| Reglas (`route` `rules`), sin modelo | 514 | 49,7 % | 0 $ |
| Claude Haiku (`route` `llm`) | 318 | 30,8 % | 0,031676 $ (0,0000996 $ por respuesta) |
| Filtro de tema, antes de las reglas y del modelo | 202 | 19,5 % | 0 $ |

Las corridas están en [`loadtest/results/`](../loadtest/results/): `2026-12-16.json` y `real-2026-12-16.json`.

Qué dicen:

- **La mitad de las peticiones ya no llega al modelo.** De las 10 peticiones de muestra, 5 las planean las reglas (rellenar, firmar, rellenar-firmar-fechar, iniciales en todas las páginas y girar una página), 2 las para el filtro y 3 van a Haiku (la fecha en el hueco de la última página y las dos preguntas sobre el contrato). Con `v3` iban 8 de 10.
- **La mediana baja de 610,5 ms a 71,4 ms porque la mitad de las respuestas son de las reglas.** El p95 (998,5 ms) y el p99 (1106,6 ms) siguen siendo el tiempo de Haiku, y quedan cerca de los de `v3` (946,8 y 1286,4 ms). El objetivo del PRD, un p95 por debajo de 5 s, se cumple.
- **El coste por petición baja de 0,00011 $ a 0,0000306 $** (−72 %): las reglas y el filtro no gastan y la llamada a Haiku cuesta 0,0000996 $ en vez de 0,000137 $, con el documento leído de caché (#123). Se hicieron 1034 peticiones por 0,031676 $, frente a 542 por 0,059841 $ con `v3`.
- **Ningún 429.** El log de la API registra 318 llamadas a Anthropic, todas 200, sin reintentos. La API tampoco respondió ningún 429 propio: todas las respuestas fueron 200.
- **La simulada da un 13 % menos de peticiones que la del 14/12** (11 016 frente a 12 680) y su p95 sube de 72,5 a 79,9 ms. No se ha buscado la causa; el p95 sigue muy por debajo del objetivo de 2000 ms.
- **Presupuesto.** Las 500 peticiones al día de la app solo cuentan las que llegan al modelo (#136). Con ese tope lleno cada día y la caché leída, la demo gastaría unos 0,050 $ al día y los 10 $ durarían unos 200 días. Si cada llamada escribiera la caché, como pasa con peticiones sueltas, costaría más (0,00045 $ con `v3`, ver la sonda); no se ha medido con `v5`.

### Corridas anteriores (14 y 15/12/2026, prompt `v3`)

| Fecha | Prueba | Usuarios | Duración (s) | Peticiones | RPS | p50 (ms) | p95 (ms) | p99 (ms) | Errores | Coste |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-14 | Simulada | 10 | 60 | 12 680 | 211,3 | 44,0 | 72,5 | — | 0 | 0 $ |
| 2026-12-15 | Real | 5 | 60,4 | 542 | 9,0 | 610,5 | 946,8 | 1286,4 | 0 | 0,0598 $ (0,00011 $ por petición) |
| 2026-12-15 | Real, parada por el tope | 20 | 5,9 | 139 | 23,6 | 680,3 | 1561,1 | 1748,7 | 0 | 0,0157 $ (0,00011 $ por petición) |

Cada corrida está en [`loadtest/results/`](../loadtest/results/): la simulada en `2026-12-14.json` y las reales en `real-2026-12-15.json` y `real-2026-12-15-20-users.json`. Las cifras dependen del ordenador en el que corre la API.

Qué decían juntas:

- **La API no es el cuello de botella.** Con el modelo simulado atiende 211 peticiones por segundo con un p95 de 72,5 ms. Con Haiku, 5 usuarios sin pausa dan 9 peticiones por segundo y la mediana sube a 610 ms: casi todo ese tiempo es la respuesta del modelo.
- **Con el modelo real se cumple el objetivo del PRD**, un p95 por debajo de 5 s: 0,95 s con 5 usuarios y 1,56 s con 20.
- **El coste por petición bajo carga es el de la caché leída:** 0,00011 $ por petición y 0,000137 $ por respuesta del modelo, lo mismo que midió la evaluación con caché (`docs/ai-usage.md`). Con tráfico continuo, cada petición encuentra la caché del prompt escrita.
- **En un minuto, 5 usuarios mandan más peticiones (542) que el tope diario de la demo (500).** Con ese tope lleno cada día y la caché leída, la demo gastaría unos 0,055 $ al día y el presupuesto de 10 $ duraría más de 180 días. Si cada petición escribiera la caché, como pasa con peticiones sueltas (0,00045 $, ver la sonda), duraría unos 44 días.

Estas corridas son anteriores a la ruta de reglas: todas las peticiones que pasaban el filtro llegaban a Haiku.

## Prueba simulada

Usa un modelo simulado, así que mide el trabajo propio de la API (guardrails, validación de la salida, límites diarios, métricas y traza) sin el tiempo de respuesta de la IA y sin gastar.

El modelo simulado se activa con `ASK_MODEL=fake` (`api/ask/infrastructure/fake_model.py`). No abre ninguna conexión de red y devuelve siempre las mismas dos acciones, rellenar y firmar, con 0 tokens y coste 0. La API escribe un aviso en el log con la primera petición a `POST /api/ask`, al crear el modelo; no al arrancar. En producción `ASK_MODEL` no se define.

### Arrancar la API simulada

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

La API no lee el `.env`: solo usa las variables del terminal. Si en ese terminal están `LANGFUSE_PUBLIC_KEY` y `LANGFUSE_SECRET_KEY`, cada petición de la prueba deja una traza en Langfuse con el entorno `loadtest`; para no llenarlo, se lanza en un terminal sin ellas.

### Lanzarla

En el mismo entorno, desde la raíz y con la API ya arrancada:

```sh
pip install -r loadtest/requirements.txt
python loadtest/run.py --output loadtest/results/AAAA-MM-DD.json
```

Cada usuario simulado envía en bucle la misma petición de rellenar un documento de una página, con su propio `X-Client-Id` (`loadtest-N`), hasta que acaba el tiempo.

| Opción | Por defecto | Qué hace |
|---|---|---|
| `--url` | `http://localhost:8000` | API contra la que se lanza. Solo admite `localhost`, `127.0.0.1` o `::1` |
| `--users` | 10 | Usuarios simultáneos |
| `--duration` | 60 | Segundos de carga |
| `--output` | — | Ruta del JSON con el resumen |
| `--max-p95-ms` | 2000 (5000 en modo real) | p95 máximo del objetivo, en milisegundos |
| `--max-error-rate` | 0 | Tasa de error máxima del objetivo |

Al terminar, imprime una tabla Markdown con la fecha, los usuarios, la duración, las peticiones, las peticiones por segundo, p50, p95 y los errores. El JSON lleva además la URL, la hora de inicio, la tasa de error y el recuento por código. Un error es una respuesta distinta de 200 o un error de red, que se cuenta con el código `network` y no para la corrida.

| Código de salida | Significado |
|---|---|
| 0 | Se cumple el objetivo |
| 1 | No se cumple |
| 2 | Argumentos no válidos, API no preparada o sin tope de gasto (modo real y sonda) |

Antes de cargar, el script comprueba que la API está preparada y sale con 2 y la causa si no lo está: la URL no es local, `--users` o `--duration` son menores que 1, `/healthz` no responde 200, la primera petición responde 429 (los límites diarios siguen bajos: hay que subir `ASK_LIMIT_PER_CLIENT`, `ASK_LIMIT_PER_IP` y `ASK_LIMIT_APP`) o la API no responde con las acciones del modelo simulado.

**Objetivo:** con 10 usuarios durante 60 segundos, ningún error y un p95 de 2000 ms como mucho. Como el modelo simulado responde al momento, el tiempo medido es el que la API añade por su cuenta; si pasara de 2 segundos, la espera se notaría antes de llamar a la IA.

## Prueba real

Carga la API local con Claude Haiku 5.5, la misma configuración que la demo salvo los límites diarios, que se suben solo para la prueba.

### Peticiones

[`loadtest/real_requests.json`](../loadtest/real_requests.json) tiene el texto de las tres páginas de [`docs/samples/contrato-servicios.pdf`](samples/contrato-servicios.pdf) y diez peticiones de una persona sobre él: rellenar, firmar, rellenar, firmar y fechar, poner la fecha, dos preguntas sobre el precio y la duración, iniciales en todas las páginas, girar una página, una pregunta fuera de tema y una inyección. Cada petición lleva el texto del documento como lo manda la web: cada página tras su línea «Página N», con la actual marcada. Cada usuario las envía en rueda, empezando por una distinta, con `X-Client-Id: loadtest-<id de corrida>-<n>`; así sus trazas llevan en Langfuse el entorno `loadtest` y no se mezclan con la demo.

### Tope de gasto

La prueba real no puede gastar más de 0,50 $ entre todas sus corridas y sondas. Tiene tres frenos:

1. **El script.** `--max-spend-usd` es obligatorio en modo real, mayor que 0 y de 0,50 como mucho. El script suma lo gastado en [`loadtest/results/real-spend.json`](../loadtest/results/real-spend.json), el registro de todas las corridas reales y sondas, y usa como tope el menor entre `--max-spend-usd` y lo que queda de los 0,50 $; si no queda, sale con 2 sin enviar nada. Durante la corrida lee cada medio segundo el coste que la API mide con el uso que devuelve Anthropic (`ask_cost_dollars_total` en `/metrics`, el mismo coste que escribe en la traza de Langfuse). Si `/metrics` no responde, lo estima: cada respuesta del modelo cuenta 0,002 $, el coste de una petición con 8000 tokens de entrada sin caché y los 1024 de salida que permite la API, redondeado hacia arriba. Deja de lanzar peticiones cuando el gasto más una reserva, una petición en vuelo por usuario a 0,002 $, llega al tope, y al terminar anota el gasto en el registro.
2. **La API.** Se arranca con `ASK_MONTHLY_BUDGET_USD` igual al tope: al llegar, responde 429 `budget_exhausted` sin llamar al modelo.
3. **Anthropic.** El espacio de trabajo de la clave tiene un límite de 10 $ al mes.

Langfuse recibe las trazas con unos segundos de retraso, así que no sirve de freno en vivo; sirve para comprobar después. En las corridas del 2026-12-15, el coste de Langfuse coincide con el de `/metrics` hasta la sexta cifra decimal: 0,059841 $ y 0,015651 $.

El freno es prudente: entre dos lecturas cuenta cada respuesta al coste máximo, 15 veces el real. Con 20 usuarios y un tope de 0,08 $, la reserva era 0,04 $ y la corrida se paró a los 5,9 s con 0,0157 $ gastados.

### Lanzarla

La API local, desde la raíz y en el entorno de la API, con `ANTHROPIC_API_KEY` y las claves de Langfuse en el entorno del terminal (no en la orden, para que no queden en el historial):

```sh
ASK_LIMIT_PER_CLIENT=1000000 ASK_LIMIT_PER_IP=1000000 ASK_LIMIT_APP=1000000 \
ASK_QUESTION_LIMIT=1000000 ASK_MONTHLY_BUDGET_USD=0.30 \
ANTHROPIC_MODEL=claude-haiku-5-5 OLLAMA_URL=http://127.0.0.1:1 ANTHROPIC_LOG=info \
uvicorn api.main:app --port 8000 2> /tmp/api.log
```

`OLLAMA_URL` apunta a un puerto cerrado para que el filtro de tema use solo reglas, como en Render. `ANTHROPIC_LOG=info` hace que el SDK de Anthropic escriba cada llamada con su código y cada reintento, sin la clave. La prueba:

```sh
python loadtest/run.py --model real --max-spend-usd 0.30 --users 5 --duration 60 \
  --output loadtest/results/real-AAAA-MM-DD.json
```

| Opción | Por defecto | Qué hace |
|---|---|---|
| `--model real` | `fake` | Modo real |
| `--max-spend-usd` | — | Tope de la corrida, obligatorio, de 0,50 como mucho |
| `--ledger` | `loadtest/results/real-spend.json` | Registro del gasto de todas las corridas reales y sondas |

`--url`, `--users`, `--duration`, `--output` y `--max-error-rate` funcionan como en la simulada; la URL tiene que ser local. Antes de cargar, las peticiones de prueba comprueban que la API responde con Claude (`model` empieza por `claude-`): el script manda las peticiones de muestra en orden hasta que una llega al modelo, porque las que planea la ruta de reglas o para el filtro responden sin `model`. Si una responde 429, 502 o con otro modelo, o ninguna llega al modelo, sale con 2 y la causa. Esas peticiones son las primeras de la corrida y cuentan en la latencia y en el coste.

El resumen añade al de la simulada p99, las respuestas del modelo, las peticiones bloqueadas por el filtro de tema, las que planeó la ruta de reglas (`route_rules`) y las que fueron al modelo (`route_llm`), según el `route` de cada respuesta, el coste total, de dónde sale (`metrics` o `estimate`), el coste por petición y por respuesta del modelo, el tope, si la corrida paró por él, el id de la corrida y su hora de fin. Cada código de error lleva el que da la API, por ejemplo `429:rate_limited` o `429:budget_exhausted`. **Objetivo:** ningún error y un p95 de 5000 ms como mucho, el de Langfuse en el PRD.

### Corrida del 2026-12-16

- **5 usuarios, 60 s, tope 0,30 $:** 1034 peticiones y ningún error. 514 las planeó la ruta de reglas, 318 llegaron a Haiku y 202 (el 19,5 %) las paró el filtro de tema. El log de la API registra 318 llamadas a Anthropic, todas 200, sin ningún 429 ni reintento. `/metrics` midió 0,031676 $; Langfuse tiene 1029 trazas con 0,031175 $. Faltan 5 trazas: la API se paró unos segundos después de la corrida y la causa probable es que no llegó a enviarlas.

### Corridas anteriores, del 2026-12-15

- **5 usuarios, 60 s, tope 0,30 $:** 542 peticiones y ningún error. 436 llegaron a Haiku y 106 (el 19,6 %) las paró el filtro de tema por reglas: son la pregunta fuera de tema y la inyección, 2 de cada 10. El log de la API registra 436 llamadas a Anthropic, todas 200, sin ningún 429 ni reintento.
- **20 usuarios, tope 0,08 $:** paró por el tope a los 5,9 s, con 139 peticiones y ningún error. Con 23,6 peticiones por segundo, el p95 sube a 1,56 s.

Las dos corridas usaron el prompt `v3`, el que tenía el código entonces. Después, la pull request #98 pasó a `v4` con una ruta de reglas que resuelve parte de las peticiones sin llamar al modelo; la corrida del 2026-12-16 mide el efecto con `v5`.

### Límites de Anthropic

Las cabeceras de una llamada de 11 tokens hecha el 2026-12-15 dan los límites de la cuenta: 4000 peticiones por minuto, 2 000 000 tokens de entrada por minuto y 400 000 de salida. Con 5 usuarios, la prueba llegó a 436 peticiones por minuto con `v3`, el 11 % del límite, y a 318 con `v5`. Con `v3`, topar con él pedía unos 70 usuarios sin pausa y unos 0,50 $ por minuto, así que no se ha provocado. La demo, con 500 peticiones al día, queda muy lejos.

Si Anthropic responde 429, el SDK reintenta una vez (`MAX_RETRIES` en `api/ask/infrastructure/anthropic_model.py`) tras esperar lo que diga su `retry-after`. Si el reintento también falla, la API responde 502 y la web dice que la IA no está disponible. Un 429 sin `retry-after` pausa la caja 15 segundos, y el doble en cada 429 seguido, hasta 2 minutos: mientras dura, la API responde 429 `budget_exhausted` sin llamar al modelo, y al acabar vuelve a probarlo, sin reiniciar (#105, [operations.md](operations.md), «Gasto de Anthropic»). `api/ask/tests/test_anthropic_model.py` y `api/ask/tests/test_provider_pause.py` prueban los dos casos.

## Sonda de Render

Mide la API desplegada sin cambiar su configuración: un primer `GET /healthz` (un arranque en frío si la API dormía), tres `GET /healthz` en caliente y `--asks` peticiones a `POST /api/ask` en serie, con las peticiones de muestra. `--asks` va de 0 a 10, muy por debajo de los límites diarios de la demo (50 por persona y 300 por IP), y es 5 por defecto. La sonda anota en el registro su gasto estimado a 0,002 $ por respuesta del modelo.

```sh
python loadtest/run.py --probe --url https://clipito-lite-api.onrender.com --asks 3 \
  --output loadtest/results/probe-AAAA-MM-DD.json
```

La API de Render se duerme tras 15 minutos sin tráfico. Para medir el arranque en frío, la sonda se lanza tras más de 15 minutos sin peticiones propias. El monitor que la despertaría de día (`.github/workflows/monitor.yml`) no corre: GitHub solo lanza los workflows programados desde la rama por defecto, `main`, y el 2026-12-15 `main` no tenía ningún workflow.

| Hora (UTC) | Minutos sin peticiones propias | Primer `/healthz` | `/healthz` en caliente, p50 | `/api/ask` | Resultado |
|---|---|---|---|---|---|
| 2026-12-15 16:07 | — | 198,5 ms | 85,8 ms | 4901, 1366 y 1167 ms | Despierta |
| 2026-12-15 16:25 | 17,5 | 159,5 ms | 119,9 ms | 1069 ms | Despierta: el mismo proceso de las 16:07 |
| 2026-12-15 16:43 | 17,9 | 557,4 ms | 71,0 ms | — | Despierta |

El arranque en frío no se pudo medir: en los tres intentos la API estaba despierta, aunque llevaba más de 15 minutos sin peticiones propias. Otro tráfico o un despliegue de `staging` la mantuvo despierta, y la sonda no distingue cuál. Si la API duerme, la web reintenta durante 60 s (`askUntilAwake` en `web/src/ask/service.js`).

Los resultados están en `loadtest/results/probe-*.json`. Las cuatro peticiones a `/api/ask` respondieron 200 con `claude-haiku-5-5`.

- **En caliente**, `/healthz` tarda unos 0,1 s desde el ordenador que lanzó la sonda y una petición de la caja, entre 1,1 y 1,4 s.
- **La primera petición de un proceso tarda más:** 4,9 s, de ellos 4,3 s dentro de la API, según Langfuse. La API carga el analizador de Presidio con la primera petición (`_engine` en `api/guards/pii.py`) y esa petición escribe la caché del prompt, que cuesta 0,00045 $ en vez de 0,00011 $. Tras un arranque en frío, esa espera se suma a la del arranque.
- **Coste real de las sondas** en Langfuse: 0,0007 $ las tres primeras peticiones y 0,00045 $ la cuarta, que llegó 17 minutos después y volvió a escribir la caché. Con tráfico suelto, como el de la demo, la mayoría de las peticiones pagan esa escritura. El registro anota 0,002 $ por petición, la estimación prudente.

## Gasto de las pruebas reales

El registro [`loadtest/results/real-spend.json`](../loadtest/results/real-spend.json) suma lo que cuenta el freno: lo medido en `/metrics` en las corridas locales y lo estimado a 0,002 $ por respuesta en las sondas. Incluye la llamada de 11 tokens que leyó los límites.

| Fecha | Qué | Peticiones | En el registro | Medido en Langfuse |
|---|---|---|---|---|
| 2026-12-15 | Sonda de las 16:07 | 3 | 0,006 $ | 0,0007 $ |
| 2026-12-15 | Llamada que leyó los límites de Anthropic | 1 | 0,000002 $ | — |
| 2026-12-15 | Corrida real, 5 usuarios | 542 | 0,059841 $ | 0,059841 $ |
| 2026-12-15 | Corrida real, 20 usuarios | 139 | 0,015651 $ | 0,015651 $ |
| 2026-12-15 | Sonda de las 16:25 | 1 | 0,002 $ | 0,00045 $ |
| 2026-12-16 | Corrida real, 5 usuarios | 1034 | 0,031676 $ | 0,031175 $ (1029 trazas) |
| | **Total** | **1720** | **0,11517 $ de 0,50 $** | **0,1078 $** |

## Producción

Ni la prueba simulada ni la real se lanzan contra producción: el script rechaza en esos modos cualquier URL que no sea local. Contra Render solo va la sonda, con como mucho 10 peticiones, muy por debajo de los límites diarios de la demo.
