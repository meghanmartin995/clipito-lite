# Gestión de riesgos

Este es el sistema de gestión de riesgos de la caja de peticiones de Clipito Lite: qué puede salir mal, cuánto puede pasar, qué lo frena y cuándo se revisa.

Se aplica como buena práctica voluntaria. El art. 9 del AI Act solo obliga a los sistemas de alto riesgo, y Clipito Lite es de riesgo limitado ([ai-act.md](ai-act.md)); el art. 95.1 permite aplicar esos requisitos de forma voluntaria a otros sistemas.

## Escala

- **Probabilidad:** baja (no se ha visto y hace falta mala suerte o un ataque dirigido), media (puede pasar con el uso normal) o alta (pasa con seguridad si no se hace nada).
- **Impacto:** bajo (molestia que la persona corrige sola), medio (la persona pierde tiempo o la caja deja de servir un rato) o alto (datos personales fuera de su sitio, gasto sin control o un documento firmado con un error).
- **Estado:** mitigado (las medidas cubren el riesgo y se comprueban con tests o con la evaluación) o mitigado en parte (queda un riesgo residual que se acepta y se explica).

## Riesgos

| Riesgo | Probabilidad | Impacto | Mitigación | Estado | Se revisa también |
|---|---|---|---|---|---|
| La IA propone una acción equivocada (otro campo, otra página, otra herramienta) | Media | Medio | Las acciones se validan contra `shared/tools.json` en `api/guards/output.py`; cada paso se ve y se deshace por separado, *Deshacer todo* quita la petición entera, y enviar y firmar con certificado esperan a la persona ([ai-act.md](ai-act.md)); `evals/` mide los aciertos y [model-card.md](model-card.md) lista los fallos | Mitigado en parte: la evaluación tiene casos que fallan | Tras cambiar el modelo o el prompt, con `python evals/run.py` |
| Datos personales llegan a Anthropic o a Langfuse | Media | Alto | Marcadores en el navegador y, en `api/guards/pii.py`, Presidio, reglas de direcciones y el NER de spaCy antes de llamar a Haiku o a Sonnet (identificadores, direcciones y nombres de personas y de lugares); las trazas no llevan el id del navegador ([dpia.md](dpia.md)); la exportación semanal solo guarda metadatos (`.github/workflows/langfuse-export.yml`) | Mitigado en parte: el NER puede dejarse algún nombre, y las cláusulas y los importes llegan a Anthropic | Tras añadir un proveedor o un dato nuevo a *Tus datos* |
| Inyección de prompt en la petición o en el texto del PDF | Baja | Alto | Filtro de tema e inyección en `api/guards/topic.py`; el texto del PDF va como datos; la IA solo puede llamar a acciones de la app ([security.md](security.md)) | Mitigado | Tras añadir una herramienta a `shared/tools.json` |
| El gasto pasa del tope de 10 $ | Baja | Medio | Límites diarios de 50 por persona y por IP (el límite de la demo), 300 por IP en la demo (`render.yaml`) y 500 por app en `api/ask/domain.py`; el que acota el gasto es el de la app, no el de persona; saldo prepago sin recarga y límite mensual en la Claude Console ([operations.md](operations.md#gasto-de-anthropic)); la prueba de carga usa el modelo simulado ([load-test.md](load-test.md)) | Mitigado | Tras cambiar los límites o el modelo |
| La API se cae o no responde | Media | Medio | Monitor cada 5 minutos salvo de 03:00 a 04:59 UTC en `.github/workflows/monitor.yml`, que abre la issue `Caída` y termina en fallo; en esa ventana no comprueba ni avisa, y una caída se ve en la comprobación de las 05:05 UTC; comprobación de producción semanal y a mano (`scripts/prod_check.py`); vuelta atrás y redespliegue en [operations.md](operations.md); prueba de carga en [load-test.md](load-test.md). Rellenar, firmar y descargar siguen funcionando en el navegador | Mitigado en parte: el plan gratis de Render no tiene redundancia | Tras cada caída |
| Se pierden los registros antes de poder revisarlos | Alta | Bajo | Langfuse borra las trazas a los 30 días; `.github/workflows/langfuse-export.yml` guarda cada lunes una copia de los metadatos de la semana durante 23 días, para que ninguno pase de 30 días ([operations.md](operations.md#exportación-semanal-de-langfuse)) | Mitigado en parte: ni el texto de las peticiones ni los metadatos se conservan más de 30 días, a propósito ([dpia.md](dpia.md)) | Tras cada exportación que termina con aviso o en fallo |
| La IA inventa una respuesta sobre el documento | Media | Medio | `check_answer` en `api/guards/output.py` cambia por un mensaje fijo la respuesta que no comparte ninguna palabra, número ni marcador con el documento, leyendo su texto y sus citas; `check_quotes` exige a cada respuesta sobre el contenido una o dos citas que estén en el documento y, si falta una o no está, la cambia por «No lo encuentro en el documento»; la web enseña la cita con su página; la etiqueta "IA" dice que puede equivocarse; los 7 casos de pregunta de `evals/` exigen la cita | Mitigado en parte: la cita prueba que la frase está en el documento, no que la respuesta diga lo mismo | Tras cambiar el modelo o el prompt |

## Revisión

Revisa los riesgos la persona responsable del proyecto. La revisión toca la tabla entera: probabilidad, impacto, mitigación y estado.

Se revisan:

- cada tres meses;
- tras cada incidente, como último paso de [incident-response.md](incident-response.md);
- tras cambiar el modelo (`ANTHROPIC_MODEL_HAIKU` o `ANTHROPIC_MODEL_SONNET`) o el prompt (`PROMPT_VERSION`), con una corrida de `python evals/run.py` y su comparación en [model-card.md](model-card.md);
- tras lo que dice cada fila en «Se revisa también».

Cada revisión deja la fecha al final de este documento.

## Revisiones

| Fecha | Qué cambió |
|---|---|
| 2026-12-14 | Primera versión |
| 2026-12-17 | El mapa de huecos usa Sonnet; los modelos salen de `ANTHROPIC_MODEL_HAIKU` y `ANTHROPIC_MODEL_SONNET` |
