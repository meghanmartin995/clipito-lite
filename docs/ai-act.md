# Clasificación según el AI Act

Reglamento (UE) 2024/1689. Esta clasificación cubre Clipito Lite tal como lo describe el [PRD](../PRD.md).

## Qué parte es IA

Solo la caja de peticiones. La persona escribe lo que necesita y Claude Haiku 5.5 (Anthropic) devuelve acciones de la app (rellenar, firmar, borrar una página) o una respuesta sobre el documento. Un modelo local (Ollama, `qwen2.5:1.5b`) comprueba antes cada petición. Rellenar, firmar, enviar y la firma digital funcionan sin IA.

## Clasificación: riesgo limitado

1. **No es una práctica prohibida (art. 5).** No manipula, no puntúa a personas ni hace reconocimiento biométrico.
2. **No es de alto riesgo (art. 6 y Anexo III).** No decide sobre empleo, crédito, educación, acceso a servicios públicos, justicia ni migración. No es componente de seguridad de un producto regulado. Ayuda a editar un documento que la persona revisa y firma ella misma.
3. **Interactúa con personas (art. 50.1).** Por eso tiene la obligación de transparencia: la persona tiene que saber que responde una IA.

Clipito Lite usa un modelo de IA de uso general, pero no lo pone en el mercado. Las obligaciones de proveedor de modelos de uso general (art. 53) son de Anthropic.

## Obligaciones que se aplican y cómo se cumplen

| Obligación | Cómo se cumple |
|---|---|
| Transparencia (art. 50.1) | Cada respuesta de la caja y la barra de pasos llevan una etiqueta "IA". Al pasar el ratón o tocarla, dice que responde una IA (Claude Haiku 5.5) y que puede equivocarse |
| Alfabetización en IA (art. 4) | El README y la `docs/system-card.md` explican qué hace la IA, qué no hace y sus límites |

## Buenas prácticas que no son obligatorias

Se aplican aunque el sistema no sea de alto riesgo, porque son baratas y se ven en la demo:

- **Supervisión humana (inspirada en el art. 14).** La IA no puede enviar un documento ni firmar con certificado por su cuenta: abre la ventana y la persona pulsa. Cada paso se ve y se deshace por separado (Deshacer o Cmd/Ctrl+Z), y *Deshacer todo*, en la barra de pasos, quita la petición entera.
- **Registro (inspirado en el art. 12).** Cada petición deja una traza en Langfuse con la versión del prompt, las herramientas, el coste y los bloqueos. Langfuse la borra a los 30 días; cada lunes, `.github/workflows/langfuse-export.yml` guarda una copia de los metadatos de la semana, sin el texto de las peticiones, durante 23 días, para que ningún metadato pase de los 30 días de [dpia.md](dpia.md) ([operations.md](operations.md#exportación-semanal-de-langfuse)).
- **Exactitud y robustez (inspiradas en el art. 15).** Un conjunto de evaluación de 42 casos (`evals/`) y tres guardrails (`docs/security.md`).
- **Gestión de riesgos (inspirada en el art. 9).** Riesgos con probabilidad, impacto, mitigación y revisión en [risk-management.md](risk-management.md).
- **Incidentes graves (inspirado en el art. 73).** Un procedimiento escrito, el mismo que para las violaciones de la seguridad de los datos del RGPD, en [incident-response.md](incident-response.md).

La gestión de riesgos y el procedimiento de incidentes aplican de forma voluntaria requisitos de los sistemas de alto riesgo (art. 95.1); no son obligaciones de Clipito Lite.

## Si mañana se pidiera una evaluación de conformidad

| Ya existe | Falta |
|---|---|
| Esta clasificación, `docs/dpia.md`, `docs/model-card.md`, `docs/data-card.md`, `docs/system-card.md` y `docs/security.md` | Evaluación con personas usuarias reales y con más idiomas que español e inglés |
| Registro de cada petición en Langfuse | Conservación de registros más allá de 30 días: no se hace, para cumplir el plazo de borrado de `docs/dpia.md` |
| Copia semanal de los metadatos de las trazas, fuera de Langfuse, durante 23 días | |
| Evaluación con dataset versionado | |
| Supervisión humana en enviar y firmar | |
| Gestión de riesgos voluntaria (art. 9): `docs/risk-management.md` | |
| Procedimiento de incidentes voluntario (art. 73): `docs/incident-response.md` | |
