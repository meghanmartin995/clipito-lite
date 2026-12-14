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
