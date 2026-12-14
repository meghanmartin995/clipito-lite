# Evaluación de impacto (DPIA) mínima

RGPD, art. 35. Clipito Lite trata documentos con datos personales (DNI/NIE, domicilio, IBAN) y usa un modelo de IA de un proveedor de EE. UU., dos criterios de la lista de la AEPD. Por eso se hace esta evaluación, aunque el volumen sea de proyecto de clase.

## Tratamientos

| Tratamiento | Datos | Dónde | Base legal | Plazo |
|---|---|---|---|---|
| Tus datos | Los seis datos | Solo en el navegador (localStorage) | No hay tratamiento en servidor | Hasta que la persona pulsa *Olvidar*, que los borra del navegador junto con el certificado guardado, y llama a `DELETE /api/me` |
| Firma, iniciales y sello | La firma escrita o dibujada, las iniciales y el sello (nombre, CIF y ciudad) | Solo en este navegador (localStorage) | No hay tratamiento en servidor | Hasta que la persona pulsa *Olvidar* en *Tus datos*, que los borra del navegador |
| Certificado digital | El fichero `.p12`/`.pfx` con la clave privada, su nombre, el titular, el emisor y la caducidad. La contraseña no se guarda | Solo en este navegador (IndexedDB), tras la primera firma con certificado | No hay tratamiento en servidor | Hasta que la persona pulsa *Olvidar* en *Tus datos* o elige otro certificado, que lo sustituye |
| Archivos | Documentos y lo rellenado o añadido en ellos | Solo en el navegador (IndexedDB) | No hay tratamiento en servidor | Hasta que la persona los quita desde *Archivos*. *Olvidar* no los borra |
| Caja de peticiones | La petición y el texto del documento, de todas sus páginas, enmascarados | Anthropic (EE. UU.) | Contrato, art. 6.1.b: es el servicio que la persona pide | Lo que diga la política de Anthropic para la API; no se usa para entrenar |
| Trazas de la caja | Lo mismo, enmascarado, más tokens, coste y latencia, con un id anónimo | Langfuse Cloud (UE) | Interés legítimo, art. 6.1.f: medir calidad y coste | 30 días, o hasta *Olvidar* |
| Errores | Pila del error, navegador | Sentry (UE) | Interés legítimo, art. 6.1.f | 30 días |
| Archivos enviados a firmar (después de la demo) | El PDF y el nombre del firmante | Supabase (Fráncfort) | Contrato, art. 6.1.b | 30 días después de la firma |
| Conversión a PDF (después de la demo) | El documento | Gotenberg, sin guardar | Contrato, art. 6.1.b | Se borra al devolver el PDF |

## Riesgos y medidas

| Riesgo | Probabilidad | Impacto | Medida |
|---|---|---|---|
| Un DNI o IBAN llega a Anthropic o a Langfuse | Media | Alto | Los datos guardados se cambian por marcadores en el navegador, y Presidio enmascara DNI, NIE, IBAN, correo y teléfono en la API antes de llamar a Haiku |
| Transferencia a EE. UU. | Segura | Medio | Cláusulas contractuales tipo del DPA de Anthropic; solo viaja texto enmascarado |
| Un PDF esconde instrucciones para sacar datos | Baja | Alto | El texto del PDF va como datos, el filtro local revisa la petición y la IA solo puede llamar a acciones de la app |
| La persona no sabe que responde una IA | Baja | Medio | Etiqueta "IA" en cada respuesta (art. 50 del AI Act) |
| No se pueden borrar los datos sin cuenta | Media | Medio | Un id anónimo por navegador; *Olvidar* llama a `DELETE /api/me`, que borra sus trazas (y sus archivos enviados, después de la demo) |
| Decisiones automatizadas (art. 22) | No aplica | — | La IA no decide nada sobre la persona: propone pasos que se ven y se deshacen |

## Derechos

- **Acceso y borrado:** *Tus datos* muestra lo guardado en el navegador; *Olvidar* lo borra allí y en el servidor.
- **Información:** el README y *Dónde se guarda cada cosa* del PRD dicen qué sale del navegador y por qué.

## Conclusión

Con las medidas de arriba, el riesgo residual es bajo. No hace falta consulta previa a la AEPD (art. 36). Se revisa si se añaden cuentas, pagos o un proveedor nuevo.
