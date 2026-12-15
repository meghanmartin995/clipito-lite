# Uso de IA

Generado el 2026-12-14 16:11 UTC. Periodo: 2026-12-09 a 2026-12-14 (UTC, los dos días incluidos).

Se regenera con `python scripts/ai_usage_report.py` desde la raíz del repositorio, o con la Action `.github/workflows/ai-usage.yml`, que se lanza a mano y abre una pull request contra `staging`.

## Caja de peticiones

### Total

| Métrica | Valor |
| --- | --- |
| Peticiones | 399 |
| Tokens de entrada | 862558 |
| Tokens de salida | 22777 |
| Coste | 0.0976 $ |
| Latencia p50 | 0.73 s |
| Latencia p95 | 2.58 s |
| Bloqueos del filtro de tema (`guard_topic`) | 77 |
| Acciones descartadas por la salida (`guard_output`) | 17 |
| Gasto frente al tope de 10 $ | 0.0976 $ (0.98%); quedan 9.9024 $ |
| Tasa de 👍 | 0% (0/1) |

La latencia p50 y p95 es la de las peticiones que llegaron al modelo; las bloqueadas por guardrail o por límite no cuentan.

### Bloqueos por motivo

| Guardrail | Motivo | Eventos |
| --- | --- | --- |
| `guard_output` | `page_out_of_range` | 10 |
| `guard_output` | `too_many_steps` | 7 |
| `guard_topic` | `injection` | 25 |
| `guard_topic` | `off_topic` | 52 |

### Peticiones por versión del prompt

| Versión | Peticiones |
| --- | --- |
| `desconocida` | 14 |
| `v1` | 90 |
| `v2` | 295 |

### Por día

| Día | Peticiones | Tokens de entrada | Tokens de salida | Coste | Gasto acumulado | p50 | p95 | `guard_topic` | `guard_output` | 👍 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-14 | 399 | 862558 | 22777 | 0.0976 $ | 0.0976 $ | 0.73 s | 2.58 s | 77 | 17 | 0% (0/1) |

### Medición del coste por petición

<!-- ask-cost:start -->
Medido el 2026-12-15 con `python evals/run.py` sobre los 42 casos, con la API en local y el filtro solo con reglas; 33 peticiones llegan a Haiku. Los tokens son la media por petición que llega a Haiku, según Langfuse.

| Medida | Sin caché (`20261215T130829Z`) | Con caché (`20261215T132023Z`) |
| --- | --- | --- |
| Tokens de entrada sin caché | 3.143,5 | 365,4 |
| Tokens de entrada leídos de caché | 0 | 2.778 |
| Tokens de entrada escritos en caché | 0 | 0 |
| Tokens de salida | 81,4 | 81,8 |
| Coste por petición | 0,00036 $ | 0,00011 $ (−70 %) |

La corrida con caché mide el caso en que cada petición lee la caché, que ya estaba escrita. La caché dura 5 minutos: la primera petición tras 5 minutos sin tráfico la escribe y cuesta unos 0,00042 $, así que el coste real depende de cuántas peticiones llegan menos de 5 minutos después de la anterior. Detalle y comprobación de precios: [docs/model-card.md](model-card.md), en «Coste con caché del prompt».

Con `v4` y la ruta de reglas, medido el mismo día sobre los 45 casos y con el mismo procedimiento, el 51,1 % de las peticiones (23 de 45) no llama al modelo: 11 las resuelve la ruta de reglas y 12 las para el filtro. Con `v3` era el 21,4 % (9 de 42). El coste por petición se da de dos formas: la media de todas las peticiones, que cuenta con 0 las que no llaman a Haiku, y el coste por llamada a Haiku en los 22 casos que llaman a Haiku con las dos versiones.

| Medida | `v3` (`20261215T132023Z`) | `v4`, tres corridas finales |
| --- | --- | --- |
| Coste por petición, media de todas | 0,0000827 $ | 0,0000538–0,0000543 $ (de −34,3 % a −35,0 %) |
| Coste por llamada a Haiku, mismos 22 casos | 0,0001122 $ | 0,0001100–0,0001111 $ (de −1,0 % a −2,0 %) |
| Coste por petición que llama a Haiku | 0,0001052 $ (33 peticiones) | 0,0001100–0,0001111 $ (22 peticiones) |

La media de las peticiones que llaman a Haiku sube con `v4` y no sirve para comparar: la ruta de reglas se lleva los casos fáciles, y los que quedan para Haiku cuestan más de media. Las finales no guardan tokens por caso; la corrida de verificación (`20261215T150401Z`), que arrancó con la caché fría, da por petición que llega a Haiku 373,5 tokens de entrada sin caché, 2.623,1 leídos de caché, 124,9 escritos en caché y 91,1 de salida, frente a 365,4, 2.778, 0 y 81,8 con `v3`. Corridas, criterio de coste y verificación: [docs/model-card.md](model-card.md), en «Corridas de `v4`».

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

Lo que sigue lo da la sesión que coordina el proyecto, no las transcripciones. El proyecto tuvo unas 30 issues, con hasta 12 agentes en paralelo. La mayoría de las respuestas de claude-sonnet-5-5 son del orquestador del delivery workflow, que corre con esfuerzo bajo. No hay coste en euros: el plan es una suscripción y no se paga por token.
<!-- build-usage:end -->
