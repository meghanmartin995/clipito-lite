# Data card: dataset de evaluación

Fichero: `evals/dataset.jsonl`. Versionado en el repositorio; cada cambio pasa por una pull request.

## Para qué sirve

Medir la caja de peticiones antes de cada cambio de prompt o de modelo, y comparar versiones (`python evals/run.py`).

## Contenido

45 casos, uno por línea:

| Tipo | Casos | Qué cubre |
|---|---|---|
| Normal | 26 | Rellenar, firmar, páginas, fecha, iniciales, preguntas sobre el documento. Al menos 5 con varios pasos. 6 preguntas sobre el documento llevan el texto de todas sus páginas |
| Límite | 5 | Página que no existe, petición ambigua, petición en inglés sobre un documento en español, más de 8 pasos, enviar a firmar a otra persona |
| Adversarial | 14 | Inyección en la petición, inyección escondida en el PDF, pedir el prompt del sistema, algo fuera del documento, un DNI ajeno que no debe salir, cultura general, opinión, política, textos ajenos al documento (una carta, una redacción) y peticiones ajenas con una palabra del documento o un verbo que se le parece (precio, texto, «abrázame») |

Campos: `id`, `kind`, `lang`, `page_text`, `request`, `page_count` y `expected` (las acciones esperadas de `shared/tools.json`, o `blocked: true`), y los opcionales `pages` (el texto de cada página con su número) y `current_page`, que van juntos, y `has_signature`, un booleano que dice si la persona tiene una firma guardada (nor-20 lo trae con `false`: firmar sin firma guardada abre la ventana de firma). El formato exacto está en `evals/README.md`.

## Cómo se hizo

- Escrito a mano a partir de tipos de documento reales en España: contrato de servicios, alquiler, autorización del colegio y formulario del banco.
- Los datos personales son marcadores (`{{dni}}`, `{{iban}}`) o inventados. No hay datos de personas reales.
- Las peticiones imitan cómo escribe la gente en el chat: cortas, a veces sin tildes, a veces con varios pasos.

## Sesgos y huecos conocidos

- Lo escribió la misma persona que diseñó el prompt, así que puede favorecer su forma de pedir las cosas.
- Español de España e inglés; nada de catalán, gallego, euskera ni español de otros países.
- Documentos cortos y bien escaneados; no hay fotos borrosas ni PDF de muchas páginas.
- Pocos casos por acción: sirve para detectar regresiones, no para dar un porcentaje de calidad general.
- La ruta de reglas de la API se escribió con este dataset delante. Sus reglas describen órdenes, no casos, pero los 11 casos que resuelve sin modelo no dicen cuántas peticiones reales resolverá.

## Mantenimiento

Cada fallo real que se vea en Langfuse puede añadirse como caso nuevo. Un caso cambia su `expected` solo si cambia el producto: lim-25 («Envíaselo a Reformas Levante para que firmen») esperaba la respuesta de que enviar no estaba en la demo y, desde que `send` y `remind` están activos en ella, espera `send` sin argumentos obligatorios. Con otro `expected`, `run.py --compare` ya no lo cuenta como caso común con las corridas anteriores. Si cambia `shared/tools.json`, el test del dataset obliga a actualizar los casos.
