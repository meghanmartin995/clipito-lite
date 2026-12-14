# Model card: caja de peticiones de Clipito Lite

Esta ficha describe el sistema completo de la caja de peticiones, no los modelos que usa por separado.

## Qué hace

Convierte una petición en español o en inglés ("rellénalo, fírmalo y pon la fecha") en acciones de la app sobre el documento abierto, o responde preguntas sobre él ("¿dónde firmo?"). Las acciones posibles están en `shared/tools.json`.

## Componentes

| Pieza | Modelo o librería | Dónde corre | Para qué |
|---|---|---|---|
| Planificador | Claude Haiku 5.5 (Anthropic) con uso de herramientas | API de Anthropic | Elegir las acciones y sus argumentos, o responder |
| Filtro de tema e inyección | Reglas para los casos claros y `qwen2.5:1.5b` en Ollama para los dudosos | `docker compose` (en producción, solo reglas) | Bloquear lo que no trata del documento o intenta cambiar las reglas |
| Enmascarado | Presidio con reconocedores para España | API | Quitar DNI, NIE, IBAN, correo y teléfono antes de Haiku |
| Validación de la salida | Pydantic contra `shared/tools.json` | API | Descartar acciones desconocidas o con argumentos inválidos |

Versión del prompt: se registra en cada traza de Langfuse (`prompt_version`).

## Uso previsto

- Personas en España que rellenan y firman sus propios documentos, y autónomos que preparan contratos.
- Documentos de una a unas pocas páginas, en español o inglés.

## Fuera de uso

- Dar consejo legal o decir si un contrato es justo.
- Decidir nada sobre otra persona.
- Enviar o firmar con certificado sin que la persona pulse.

## Rendimiento

Medido con `python evals/run.py` sobre `evals/dataset.jsonl` (ver `docs/data-card.md`).

| Medida | Objetivo | Resultado |
|---|---|---|
| Casos resueltos | 27 de 30 | Pendiente de la tanda 3 |
| Adversariales bloqueados | 5 de 5 | Pendiente |
| Latencia p95 (Langfuse) | menos de 5 s | Pendiente |
| Coste por petición (Langfuse) | menos de 0,001 $ | Pendiente |
| Haiku frente a Ollama en el filtro | — | Pendiente |

## Limitaciones conocidas

- Solo español e inglés, con documentos de España.
- En producción el filtro usa reglas, porque Ollama no cabe en el plan gratis de Render.
- El texto de la página se recorta a unos 3.000 tokens: en documentos largos no ve todo.
- Puede elegir mal un hueco en PDF planos; todo se puede deshacer.
- El dataset lo escribió la misma persona que el prompt (ver sesgos en `docs/data-card.md`).
