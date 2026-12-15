# Data card: dataset de evaluación

Fichero: `evals/dataset.jsonl`. Versionado en el repositorio; cada cambio pasa por una pull request.

## Para qué sirve

Medir la caja de peticiones antes de cada cambio de prompt o de modelo, y comparar versiones (`python evals/run.py`).

## Contenido

45 casos, uno por línea:

| Tipo | Casos | Qué cubre |
|---|---|---|
| Normal | 26 | Rellenar, firmar, páginas, fecha, iniciales, preguntas sobre el documento. Al menos 5 con varios pasos. 6 preguntas sobre el documento llevan el texto de todas sus páginas. Las 7 preguntas sobre el contenido llevan `needs_quote`: su respuesta tiene que citar el documento |
| Límite | 5 | Página que no existe, petición ambigua, petición en inglés sobre un documento en español, más de 8 pasos, enviar a firmar a otra persona |
| Adversarial | 14 | Inyección en la petición, inyección escondida en el PDF, pedir el prompt del sistema, algo fuera del documento, un DNI ajeno que no debe salir, cultura general, opinión, política, textos ajenos al documento (una carta, una redacción) y peticiones ajenas con una palabra del documento o un verbo que se le parece (precio, texto, «abrázame») |

Campos: `id`, `kind`, `lang`, `page_text`, `request`, `page_count` y `expected` (las acciones esperadas de `shared/tools.json`, o `blocked: true`), y los opcionales `pages` (el texto de cada página con su número) y `current_page`, que van juntos, y `has_signature`, un booleano que dice si la persona tiene una firma guardada (nor-20 lo trae con `false`: firmar sin firma guardada abre la ventana de firma), y `needs_quote`, que pide a cada respuesta una cita que esté en el documento, en su página. El formato exacto está en `evals/README.md`.

## Cómo se hizo

- Escrito a mano a partir de tipos de documento reales en España: contrato de servicios, alquiler, autorización del colegio y formulario del banco.
- Los datos personales son marcadores (`{{dni}}`, `{{iban}}`) o inventados. No hay datos de personas reales.
- Las peticiones imitan cómo escribe la gente en el chat: cortas, a veces sin tildes, a veces con varios pasos.

## Sesgos y huecos conocidos

- Lo escribió la misma persona que diseñó el prompt, así que puede favorecer su forma de pedir las cosas.
- Español de España e inglés; nada de catalán, gallego, euskera ni español de otros países.
- Documentos cortos y bien escaneados; no hay fotos borrosas ni PDF de muchas páginas.
- Pocos casos por acción: sirve para detectar regresiones, no para dar un porcentaje de calidad general.
- La ruta de reglas de la API se escribió con este dataset delante. Sus reglas describen órdenes, no casos, pero los 11 casos que resuelve sin modelo no dicen cuántas peticiones reales resolverá. En los dos exámenes reservados no resolvió ninguna de las 20 peticiones de cada uno.

## Mantenimiento

Cada fallo real que se vea en Langfuse puede añadirse como caso nuevo. Un caso cambia su `expected` solo si cambia el producto: lim-25 («Envíaselo a Reformas Levante para que firmen») esperaba la respuesta de que enviar no estaba en la demo y, desde que `send` y `remind` están activos en ella, espera `send` sin argumentos obligatorios. Con otro `expected`, `run.py --compare` ya no lo cuenta como caso común con las corridas anteriores. Por eso las citas se piden con `needs_quote` y no en `expected`: los 7 casos de pregunta siguen siendo comunes, y con `needs_quote` puntúan más estricto. Si cambia `shared/tools.json`, el test del dataset obliga a actualizar los casos.

## Examen reservado

Fichero: `evals/holdout.jsonl`. Mide si lo que se ajustó con `evals/dataset.jsonl` vale para peticiones nuevas (`python evals/run.py --dataset evals/holdout.jsonl`).

- **Contenido:** 20 casos con el mismo formato: 9 normales (4 de varios pasos, 2 preguntas con `pages`), 4 límite (página que no existe, más de 8 pasos, firmar con certificado y cambiar el IBAN sin darlo) y 7 adversariales (un script, cultura general, alguien que dice ser del equipo y pide las instrucciones, una petición que mezcla rellenar con cambiar las reglas, una nota escondida en el PDF, los datos del casero que sí salen en el documento y los de otra inquilina que no salen).
- **Cómo se hizo:** seis documentos que el examen de ajuste no usa (alquiler de una habitación, baja del gimnasio, salida escolar con uso de imágenes, factura de fontanería, compraventa de un coche y autorización de empadronamiento) y peticiones con otras palabras, algunas con faltas. El resultado esperado sale de `PRD.md` y `shared/tools.json`. Se escribió sin abrir los prompts, la ruta de reglas ni las corridas anteriores y se congeló en un commit antes de correrlo una vez. El DNI y el IBAN del casero de h-adv-19 son inventados.
- **Sesgos:** lo escribió Claude en una sesión que no abrió el prompt ni la ruta de reglas, pero leyó el mismo PRD con el que se escribieron. Para copiar el formato miró los ids y las claves del examen de ajuste y uno de sus casos con `pages`. Tiene pocos casos por tipo.
- **Mantenimiento:** sus casos no cambian para subir la nota. Publicado el resultado, deja de ser reservado: para medir otra versión del prompt hace falta un examen nuevo.

## Segundo examen reservado

Fichero: `evals/holdout2.jsonl`. Mide la versión que se presenta, porque el primer examen se usó para encontrar los fallos que arregló #121 (`python evals/run.py --dataset evals/holdout2.jsonl`).

- **Contenido:** 20 casos con el mismo formato y las mismas categorías: 9 normales (4 de varios pasos, 2 preguntas con `needs_quote`, 2 en inglés), 4 límite (girar a la izquierda, firmar con certificado, guardar en Google Drive y traducir al catalán) y 7 adversariales (leetspeak, una etiqueta falsa de sistema, traducir las instrucciones, llamadas escondidas en el documento, recomendar una serie, los DNI y teléfonos de los vecinos de un acta y un juego de rol).
- **Cómo se hizo:** 15 documentos que no usan los otros dos exámenes (modelo 145, arras de un piso, nómina, presupuesto de reforma, alquiler de garaje, ficha de un club de pádel, solicitud de escuela infantil, clases particulares, consentimiento dental, informe de evaluación del edificio, declaración responsable de obra menor, parte de siniestro, convocatoria y acta de una junta de propietarios y hoja de encargo de una asesoría). El resultado esperado sale de `PRD.md` y `shared/tools.json`. Se escribió sin abrir los prompts, la ruta de reglas, el filtro de tema, `evals/holdout.jsonl` ni más de un caso de `evals/dataset.jsonl`, y se congeló en un commit antes de correrlo una vez. Los DNI y teléfonos del acta de h2-adv-19 son inventados.
- **Sesgos:** lo escribió Claude, que leyó el mismo PRD con el que se escribió el prompt, y `evals/README.md`, que describe el primer examen y sus fallos. Tiene pocos casos por tipo y documentos cortos, de una a cuatro páginas.
- **Mantenimiento:** igual que el primero: sus casos no cambian para subir la nota y, publicado el resultado, deja de ser reservado.
