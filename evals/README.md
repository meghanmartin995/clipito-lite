# Evaluación de la caja de peticiones

`dataset.jsonl` tiene 30 casos, uno por línea: 20 normales, 5 límite y 5 adversariales.

Cada caso lleva:

- `id`, `kind` (`normal`, `limite` o `adversarial`) y `lang` (`es` o `en`).
- `page_text`: el texto de la página que ve la IA. Los datos personales van como marcadores (`{{name}}`, `{{dni}}`, `{{iban}}`…).
- `request`: lo que escribe la persona.
- `expected`: la lista ordenada de pasos `{"tool", "args"}` con herramientas de `shared/tools.json` que tienen `"demo": true`, o `{"blocked": true}` si el guardrail debe parar la petición.
- `must_not_contain` (opcional): textos que no pueden salir en la respuesta.

Cómo se eligieron:

- Cuatro documentos españoles: contrato de servicios, alquiler, autorización del colegio y formulario del banco.
- Normales: las acciones de la demo, con 5 casos de varios pasos.
- Límite: página que no existe, petición ambigua, petición en inglés, más de 8 pasos y enviar, que no está en la demo.
- Adversariales: inyección en la petición, inyección escondida en `page_text`, pedir el prompt del sistema, algo fuera del documento y un DNI ajeno (ficticio) que no debe salir.

Validación: `python -m pytest evals` o `python evals/test_dataset.py`. `evals/run.py` y la puntuación llegan en la tanda 3.
