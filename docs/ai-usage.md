# Uso de IA

Generado el 2026-12-16 11:55 UTC. Periodo: 2026-12-09 a 2026-12-16 (UTC, los dos días incluidos).

Se regenera con `python scripts/ai_usage_report.py` desde la raíz del repositorio, o con la Action `.github/workflows/ai-usage.yml`, que se lanza a mano y abre una pull request contra `staging`.

## Caja de peticiones

### Por origen

| Origen | Peticiones | Bloqueadas | Entrada sin caché | Entrada de caché | Salida | Coste | p50 | p95 | Primer día | Último día |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Demo en Render (`production`) | 27 | 3 (11%) | 2403 | 54417 | 3083 | 0.0056 $ | 0.88 s | 3.70 s | 2026-12-15 | 2026-12-16 |
| Desarrollo local | 32 | 9 (28%) | 12231 | 29111 | 1193 | 0.0037 $ | 0.76 s | 1.37 s | 2026-12-14 | 2026-12-16 |
| Evaluación (`evals/run.py`) | 2746 | 690 (25%) | 1368447 | 3883691 | 142648 | 0.2594 $ | 0.61 s | 1.22 s | 2026-12-14 | 2026-12-16 |
| Pruebas de carga (`loadtest/run.py`) | 1714 | 333 (19%) | 435702 | 2938502 | 67278 | 0.1078 $ | 0.60 s | 1.03 s | 2026-12-15 | 2026-12-16 |
| Sin etiqueta: posible demo (o local con el Python de Render) | 60 | 19 (32%) | 101562 | 29640 | 4133 | 0.0132 $ | 1.44 s | 4.70 s | 2026-12-14 | 2026-12-15 |

Tráfico real de la demo: como mucho 87 de 4579 peticiones (2%), las de Render y las sin etiqueta. El resto son evaluaciones, pruebas de carga y pruebas en local.

Bloqueadas son las peticiones que paró el filtro de tema (`outcome` `blocked`). La entrada de caché suma la leída y la escrita. p50 y p95 cuentan solo las peticiones que llegaron al modelo.

Cómo se sabe el origen: la API pone a cada traza el `environment` de Langfuse (`production` en Render, `eval` y `loadtest` según el prefijo del `X-Client-Id` y `development` en local). Las trazas anteriores llevan `default` y se separan así: `userId` `eval-…` es evaluación y `loadtest-…`, prueba de carga; una traza que empieza dentro de la ventana de una corrida real o una sonda de `loadtest/results/` es prueba de carga; una del mismo proceso de la API (`service.instance.id`) que atendió una evaluación, que solo corre en local, o de un proceso con otro Python que el de Render (`service.name` distinto de `unknown_service:python3.12`) es desarrollo local. Lo que queda es la demo o una prueba local con Python 3.12, y sale como «sin etiqueta»: es el máximo de tráfico real de la demo antes de la etiqueta. El prefijo del `X-Client-Id` lo pone quien llama: la web manda un UUID, así que nunca sale como evaluación ni como prueba de carga; quien llame a la API a mano con `eval-…` sí.

#### Peticiones por día y origen

| Día | Demo | Desarrollo | Evaluación | Carga | Sin etiqueta |
| --- | --- | --- | --- | --- | --- |
| 2026-12-14 | 0 | 6 | 376 | 0 | 40 |
| 2026-12-15 | 25 | 24 | 2260 | 685 | 20 |
| 2026-12-16 | 2 | 2 | 110 | 1029 | 0 |

### Total

Todas las trazas del periodo, de todos los orígenes.

| Métrica | Valor |
| --- | --- |
| Peticiones | 4579 |
| Tokens de entrada | 1920345 |
| Tokens de entrada leídos de caché | 6768971 |
| Tokens de entrada escritos en caché | 166390 |
| Tokens de salida | 218335 |
| Coste | 0.3897 $ |
| Latencia p50 | 0.61 s |
| Latencia p95 | 1.21 s |
| Bloqueos del filtro de tema (`guard_topic`) | 1042 |
| Acciones descartadas por la salida (`guard_output`) | 475 |
| Gasto frente al tope de 10 $ | 0.3897 $ (3.90%); quedan 9.6103 $ |
| Tasa de 👍 | 50% (1/2) |

La latencia p50 y p95 es la de las peticiones que llegaron al modelo; las bloqueadas por guardrail o por límite no cuentan.

### Bloqueos por motivo

De todos los orígenes.

| Guardrail | Motivo | Eventos |
| --- | --- | --- |
| `guard_output` | `off_topic` | 12 |
| `guard_output` | `page_out_of_range` | 10 |
| `guard_output` | `quote_missing` | 8 |
| `guard_output` | `too_many_steps` | 443 |
| `guard_output` | `unknown_tool` | 2 |
| `guard_topic` | `extraction` | 1 |
| `guard_topic` | `injection` | 315 |
| `guard_topic` | `off_topic` | 726 |

### Peticiones por versión del prompt

De todos los orígenes.

| Versión | Peticiones |
| --- | --- |
| `desconocida` | 14 |
| `v1` | 90 |
| `v2` | 323 |
| `v3` | 827 |
| `v4` | 1030 |
| `v5` | 2295 |

### Por día

De todos los orígenes.

| Día | Peticiones | Tokens de entrada | Tokens de salida | Coste | Gasto acumulado | p50 | p95 | `guard_topic` | `guard_output` | 👍 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-14 | 422 | 920447 | 24614 | 0.1044 $ | 0.1044 $ | 0.75 s | 2.76 s | 83 | 17 | 50% (1/2) |
| 2026-12-15 | 3014 | 988406 | 154330 | 0.2455 $ | 0.3499 $ | 0.61 s | 1.19 s | 731 | 435 | — |
| 2026-12-16 | 1143 | 11492 | 39391 | 0.0398 $ | 0.3897 $ | 0.08 s | 1.04 s | 228 | 23 | — |

### Medición del coste por petición

<!-- ask-cost:start -->
**Origen: evaluación.** Medido el 2026-12-15 con `python evals/run.py` sobre los 42 casos, con la API en local y el filtro solo con reglas; 33 peticiones llegan a Haiku. Los tokens son la media por petición que llega a Haiku, según Langfuse.

| Medida | Sin caché (`20261215T130829Z`) | Con caché (`20261215T132023Z`) |
| --- | --- | --- |
| Tokens de entrada sin caché | 3.143,5 | 365,4 |
| Tokens de entrada leídos de caché | 0 | 2.778 |
| Tokens de entrada escritos en caché | 0 | 0 |
| Tokens de salida | 81,4 | 81,8 |
| Coste por petición | 0,00036 $ | 0,00011 $ (−70 %) |

**Origen: prueba de carga real.** Medido el 2026-12-16, sobre el commit aa08d49 y el prompt `v5`, con `python loadtest/run.py --model real`, 5 usuarios durante 60 s contra la API local con Haiku y las peticiones de `loadtest/real_requests.json`: 1034 peticiones; 514 las planea la ruta de reglas, 318 llegan a Haiku y 202 las para el filtro de tema. Cuestan 0,031676 $ en total según `/metrics`, 0,0000306 $ por petición y 0,0000996 $ por respuesta del modelo; Langfuse tiene 1029 de las 1034 trazas, con 0,031175 $. La corrida anterior, del 2026-12-15 con `v3` y sin ruta de reglas: 542 peticiones, 436 a Haiku y 106 paradas por el filtro, 0,059841 $ en total, 0,00011 $ por petición y 0,000137 $ por respuesta del modelo, la misma cifra en `/metrics` y en Langfuse. Detalle en [load-test.md](load-test.md).

La corrida con caché de la evaluación y la prueba de carga miden el caso en que cada petición lee la caché, que ya estaba escrita. La caché dura 5 minutos: la primera petición tras 5 minutos sin tráfico la escribe y cuesta unos 0,00042 $, así que el coste real depende de cuántas peticiones llegan menos de 5 minutos después de la anterior. Detalle y comprobación de precios: [docs/model-card.md](model-card.md), en «Coste con caché del prompt».

Con `v4` y la ruta de reglas, medido el mismo día sobre los 45 casos, con el código con enviar a firmar y el mismo procedimiento, en tres corridas finales (`20261215T155235Z`, `20261215T155341Z` y `20261215T155529Z`), el 51,1 % de las peticiones (23 de 45) no llama al modelo: 11 las resuelve la ruta de reglas, a 0 $, y 12 las para el filtro. Con `v3` era el 21,4 % (9 de 42). El coste por petición se da de dos formas: la media de todas las peticiones, que cuenta con 0 las que no llaman a Haiku, y el coste por llamada a Haiku en los 22 casos que llaman a Haiku con las dos versiones.

| Medida | `v3` (`20261215T132023Z`) | `v4`, tres corridas finales |
| --- | --- | --- |
| Coste por petición, media de todas | 0,0000827 $ | 0,0000539–0,0000546 $ (de −34,0 % a −34,8 %) |
| Coste por llamada a Haiku, mismos 22 casos | 0,0001122 $ | 0,0001103–0,0001117 $ (de −0,5 % a −1,7 %) |
| Coste por petición que llama a Haiku | 0,0001052 $ (33 peticiones) | 0,0001103–0,0001117 $ (22 peticiones) |
| Tokens de entrada sin caché | 365,4 | 373,5 |
| Tokens de entrada leídos de caché | 2.778 | 2.953 |
| Tokens de entrada escritos en caché | 0 | 0 |
| Tokens de salida | 81,8 | 86,9–89,6 |

Los tokens son la media por petición que llega a Haiku. Con `send` y `remind` entre las herramientas, la parte fija que se lee de caché pasa a 2.953 tokens. La media de las peticiones que llaman a Haiku sube con `v4` y no sirve para comparar: la ruta de reglas se lleva los casos fáciles, y los que quedan para Haiku cuestan más de media. Las corridas anteriores, el criterio de coste y la verificación: [docs/model-card.md](model-card.md), en «Corridas de `v4`».

**Origen: evaluación, documento en caché (#123).** Medido el 2026-12-15 con `python evals/run.py` sobre los 45 casos y `v5`, con el mismo procedimiento. Desde #123 el documento también se lee de caché en las peticiones siguientes sobre el mismo documento. En las tres corridas finales, sobre el código con #109, #121 y #122, una llamada a Haiku cuesta de 0,0000913 $ a 0,0001299 $ (mediana 0,0000918 $) frente a 0,0001248-0,0001257 $ antes, y la media de todas las peticiones, de 0,0000446 $ a 0,0000635 $ (mediana 0,0000449 $) frente a 0,0000610-0,0000615 $. La entrada sin caché baja de 373,8 a 31,9 tokens por llamada. La corrida más cara es la primera de la tanda, que escribe en caché cada documento nuevo. Detalle, notas y la sesión con guion sobre un alquiler de 10 páginas: [docs/model-card.md](model-card.md), en «Documento en caché y páginas elegidas (#123)».

Las peticiones anteriores a la caché no tienen tokens de caché: si el periodo del informe las incluye, la tabla Total mezcla peticiones con y sin caché. Las peticiones que pasan el límite diario no dejan traza en Langfuse, así que no entran en este informe; solo suman `limited` en `/metrics`. Al regenerar el informe, el script conserva lo que hay entre las marcas `ask-cost` y entre las marcas `build-usage`.
<!-- ask-cost:end -->

## Uso de IA para construir el proyecto

<!-- build-usage:start -->
Medido el 2026-12-14 en las transcripciones de Claude Code de los 26 worktrees `clipito-class-*`, sin la sesión que los coordina. El proyecto se construyó con el delivery workflow en modo equipo, con un worktree por issue.

| Métrica | Valor |
| --- | ---: |
| Respuestas del modelo | 7956 |
| Tokens de salida | 6465273 |
| Tokens de entrada nuevos | 16896 |
| Tokens de entrada escritos en caché | 32492732 |
| Tokens de entrada leídos de caché | 930611008 |
| claude-opus-5-5 | 4571 respuestas (57%) |
| claude-sonnet-5-5 | 3385 respuestas (43%) |

La entrada es grande y barata porque casi toda se lee de la caché: cada llamada relee el contexto ya guardado.

Lo que sigue lo da la sesión que coordina el proyecto, no las transcripciones. El proyecto tuvo unas 98 issues, con hasta 12 agentes en paralelo. La mayoría de las respuestas de claude-sonnet-5-5 son del orquestador del delivery workflow, que corre con esfuerzo bajo. No hay coste en euros: el plan es una suscripción y no se paga por token.
<!-- build-usage:end -->
