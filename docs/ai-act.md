# Clasificación según el AI Act

Reglamento (UE) 2024/1689. Esta clasificación cubre Clipito Lite tal como lo describe el [PRD](../PRD.md).

## Qué parte es IA

Solo la caja de peticiones. La persona escribe lo que necesita y Claude Haiku 5.5 (Anthropic) devuelve acciones de la app (rellenar, firmar, borrar una página) o una respuesta sobre el documento. En Chrome, cuando el navegador la tiene, su IA integrada responde en el dispositivo las preguntas y los resúmenes y traduce el documento; las acciones van siempre a Haiku. Antes, un filtro de tema e inyección revisa cada petición que llega a la API. Unas reglas deciden los casos claros: bloquean una inyección evidente o una petición ajena y dejan pasar la que trata del documento. En local, con `docker compose`, las dudosas van a un modelo local (Ollama, `qwen2.5:1.5b`), que tiene 2 segundos para decidir; si no responde, la petición sigue. En producción, en Render, no hay Ollama: las reglas deciden solas y las dudosas siguen a Haiku y a la validación de la salida. Rellenar, firmar, enviar y la firma digital funcionan sin IA.

## Clasificación: riesgo limitado

1. **No es una práctica prohibida (art. 5).** No manipula, no puntúa a personas ni hace reconocimiento biométrico.
2. **No es de alto riesgo (art. 6 y Anexo III).** No decide sobre empleo, crédito, educación, acceso a servicios públicos, justicia ni migración. No es componente de seguridad de un producto regulado. Ayuda a editar un documento que la persona revisa y firma ella misma.
3. **Interactúa con personas (art. 50.1).** Por eso tiene la obligación de transparencia: la persona tiene que saber que responde una IA.

Clipito Lite no introduce en el mercado ningún modelo de IA de uso general: integra modelos de terceros en su propio sistema de IA, la caja de peticiones, del que es proveedor (art. 3, puntos 3 y 68). Las obligaciones de proveedor de modelos de uso general (art. 53) son de Anthropic, por Claude Haiku 5.5, y de Google, por el modelo de la IA integrada de Chrome; las del modelo local `qwen2.5:1.5b` son de Alibaba, con las exenciones del art. 53.2 si su licencia es abierta. El art. 25 no se aplica mientras el sistema no sea de alto riesgo. Quien usa la app para algo personal no es responsable del despliegue (art. 3.4).

## Obligaciones que se aplican y cómo se cumplen

| Obligación | Cómo se cumple |
|---|---|
| Transparencia (art. 50.1) | Cada respuesta de la caja y la barra de pasos llevan una etiqueta "IA". Al pasar el ratón o tocarla, nombra el modelo que respondió (Claude Haiku 5.5, el modelo local o la IA de Chrome) y dice que puede equivocarse. Los pasos que planea la ruta de reglas de la API, sin modelo, llevan en su lugar la etiqueta «Reglas» («Rules» en inglés), que al pasar el ratón o tocarla dice que los planearon reglas sin IA |
| Información en la primera interacción (art. 50.5) | La etiqueta "IA" sale ya con la primera respuesta de la caja y con la primera barra de pasos, en español y en inglés |
| Marcado del contenido generado en formato legible por máquina (art. 50.2, desde el 2 de diciembre de 2026) | La respuesta de `/api/ask` lleva `model`, con el id del modelo que respondió. En la página, cada respuesta, la barra de pasos y la copia traducida llevan un elemento `abbr` de clase `ai` cuyo `title` nombra ese modelo; en los pasos de la ruta de reglas (`route` `rules`, con `model` vacío), el `title` dice que los planearon reglas sin IA. La traducción es una copia de lectura que no cambia el documento ni lo que dice, así que puede acogerse a la excepción de no alterar la semántica de la entrada. Cuando la caja cambia el documento (cualquier paso salvo `answer`, `find_text`, `ask_user`, `translate`, `download`, `open_file`, `send` y `remind`), el PDF que se descarga o se envía lleva la marca en sus metadatos: en el diccionario Info, `ClipitoAIAssisted` (`true`), `ClipitoAIModel` y `ClipitoAIDescription`; en el XMP, `clipito:aiAssisted`, `clipito:aiModel` y `clipito:aiDescription` (espacio de nombres `https://lite.clipito.app/ns/ai/1.0/`) y el tipo de origen digital de IPTC `compositeWithTrainedAlgorithmicMedia`. La marca se guarda con el original en IndexedDB, así que sigue en otra visita, y deshacer el paso no la quita. Los pasos que solo planea la ruta de reglas no dejan esa marca; si en el mismo documento hay también un paso de un modelo, la marca queda por ese paso. Lo que se rellena o se firma sin la caja no lleva marca |
| Alfabetización en IA (art. 4) | El README y la `docs/system-card.md` explican qué hace la IA, qué no hace y sus límites |

## Buenas prácticas que no son obligatorias

Se aplican aunque el sistema no sea de alto riesgo, porque son baratas y se ven en la demo:

- **Supervisión humana (inspirada en el art. 14).** La IA no puede enviar un documento ni firmar con certificado por su cuenta. Para enviar, abre la ventana y la persona pulsa. Para el certificado, abre un campo de contraseña en el sitio de firma (o la ventana del certificado si no hay uno guardado), y escribir la contraseña y pulsar Intro o «Firmar» es la confirmación de la persona. Cada paso se ve y se deshace por separado (Deshacer o Cmd/Ctrl+Z), y *Deshacer todo*, en la barra de pasos, quita la petición entera.
- **Registro (inspirado en el art. 12).** Cada petición dentro del límite diario deja una traza en Langfuse con la versión del prompt, las herramientas, el coste y los bloqueos; las que pasan el límite solo suman `limited` en `/metrics`. Langfuse la borra a los 30 días; cada lunes, `.github/workflows/langfuse-export.yml` guarda una copia de los metadatos de la semana, sin el texto de las peticiones, durante 23 días, para que ningún metadato pase de los 30 días de [dpia.md](dpia.md) ([operations.md](operations.md#exportación-semanal-de-langfuse)).
- **Exactitud y robustez (inspiradas en el art. 15).** Un conjunto de evaluación de 45 casos (`evals/`) y tres guardrails (`docs/security.md`).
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
