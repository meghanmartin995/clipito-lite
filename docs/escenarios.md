# Escenarios de prueba

Situaciones reales para probar el [prototipo](../prototype.html) de principio a fin. Complementan los [casos de uso](use-cases.md). Cada escenario dice qué hace la persona y qué tiene que pasar.

## Situaciones habituales

| # | Situación | Qué hace | Qué tiene que pasar |
|---|---|---|---|
| H1 | Laura, autónoma, firma un contrato con un cliente | Abre el contrato, rellena, firma, copia el enlace y se lo manda por WhatsApp; Juan firma en el móvil o en el ordenador | Ve "Esperando a Juan", luego "Juan ha firmado"; descarga el PDF firmado |
| H2 | Marta firma el contrato de alquiler que le mandó el casero | Suelta el PDF, rellena, firma, descarga | Nunca le obliga a enviar; la sugerencia de enviar se puede ocultar con la × de "Enviar a…" |
| H3 | Un padre firma la autorización de una excursión | + → Firma, Fecha y Marca donde tocan, descarga | Cada cosa queda donde hizo clic; se puede mover y quitar |
| H4 | Una pequeña empresa sella y firma un presupuesto | + → Sello de empresa (primera vez), firma, envía | El sello pide los datos una vez y la siguiente vez ya los recuerda |
| H5 | Alguien tiene que adjuntar la copia de su DNI a una solicitud | Añadir PDF con la copia del DNI | La copia queda como una página más, en el mismo PDF |
| H6 | Firma con certificado para un trámite | Suelta el .p12 en el documento, contraseña, Firmar | Aparece "Firmado digitalmente por…"; si después cambia el texto, avisa de que la firma deja de valer |
| H7 | La misma persona vuelve con otro documento | Abre otro PDF con los datos recordados | Rellenar y firmar en dos toques, sin volver a escribir nada |
| H8 | Lo hace todo desde el móvil | Abre, rellena, firma con el dedo | Todo cabe en pantalla; las ventanas salen desde abajo |

## Casos límite

| # | Situación | Qué tiene que pasar |
|---|---|---|
| L1 | Abre un archivo que no es PDF | "Eso no es un PDF. Abre un archivo .pdf" |
| L2 | Escribe un DNI con la letra mal | No rellena; marca el campo y explica qué revisar |
| L3 | Olvida sus datos en Tus datos | El siguiente documento vuelve a pedirlos |
| L4 | Intenta borrar la única página | "Un PDF necesita al menos una página" |
| L5 | Pide "quita la página 9" en un PDF de 3 | "No hay página 9"; no cambia nada |
| L6 | Escribe algo que la caja no entiende | Respuesta con ejemplos de lo que sí sabe hacer |
| L7 | Suelta un archivo de certificado que no es .p12/.pfx | "Usa un archivo .p12 o .pfx"; Firmar sigue desactivado |
| L8 | Empieza a colocar algo y se arrepiente | Esc cancela; no queda nada en la página |
| L9 | Añade un texto y lo deja vacío | El texto vacío desaparece solo |
| L10 | Cambia una frase cuando ya firmaron los dos | Avisa de que la otra persona no ha visto el cambio |
| L11 | Borra el nombre del archivo y pulsa Enter | Vuelve el nombre anterior |
| L12 | Quita todos sus archivos | Solo queda "Abre un documento"; Deshacer los recupera |
| L13 | Deja vacío "Quién firma" | Se envía igual; dice "Esperando a la otra persona" |
| L14 | Borra el nombre de quien firma | *Copiar enlace* no sube nada y lleva al campo del nombre |
| L15 | Pulsa Deshacer sin haber hecho nada | "Nada que deshacer" |
| L16 | Juan firma antes que ella | "Juan ha firmado. Te toca a ti." y el botón sigue con su paso |
| L17 | Juan rechaza y ella lo reenvía | Ve el motivo; al reenviar vuelve a "Esperando a Juan" |
| L18 | Juan abre el enlace cuando ya había firmado | Ve que ya está firmado; no puede firmar dos veces |
| L19 | Pide firmar cuando ya está firmado | "Ya está firmado." |
| L20 | Supera 50 peticiones en un día | Avisa del límite; todo lo demás sigue funcionando |
| L21 | Pega texto (no una imagen) fuera de un campo | No pasa nada raro |
| L22 | Nombre de archivo muy largo en el móvil | Se corta con "…" sin romper la barra |

## Segunda ronda

### Situaciones habituales

| # | Situación | Qué hace | Qué tiene que pasar |
|---|---|---|---|
| H9 | Une el contrato y un anexo | Añadir PDF, arrastra el anexo al principio, descarga solo una página | El orden cambia en miniaturas y documento; descarga la página que está viendo |
| H10 | Envía a otra persona, no a Juan | Cambia "Quién firma" a María López | Todo dice María: el aviso, la etiqueta de espera y la pantalla de quien firma |
| H11 | Busca algo en un contrato largo | "busca IVA" en la caja | Marca cada resultado y dice cuántos hay |
| H12 | Firma con el móvil por QR | Ventana de firma → Con el móvil → escanea → firma con el dedo | La firma del móvil queda como su firma |
| H13 | Cambia el precio antes de enviarlo | Edita la frase del precio y envía | Juan ve el texto nuevo |
| H14 | Pone sus iniciales en cada página | + → Iniciales en cada página | Cada página tiene sus iniciales |
| H15 | Cambia su firma después | Clic en su firma → nueva firma | La firma del documento se actualiza |

### Casos límite

| # | Situación | Qué tiene que pasar |
|---|---|---|
| L23 | Deshace después de que Juan firme | Se deshace lo suyo; la firma de Juan no desaparece |
| L24 | Borra una página con cosas añadidas y deshace | Vuelve la página con todo lo que tenía |
| L25 | Gira una página con cosas añadidas | Lo añadido sigue en la página |
| L26 | Cierra la ventana de datos con Esc | No se guarda nada ni se rellena |
| L27 | Cambia el nombre del archivo y descarga | El archivo descargado usa el nombre nuevo |
| L28 | Pulsa Enviar mientras espera | Copia otra vez el mismo enlace; no sube nada |
| L29 | Pide "deshaz" en la caja | Deshace lo último |
| L30 | Pega una imagen en el documento | No se añade nada; las imágenes llegan más adelante |
| L31 | Pulsa dos veces Descargar en la ventana | Una sola descarga |
| L32 | Quita de Archivos el documento que tenía abierto y lo vuelve a abrir | Lo recupera tal como estaba si deshace; si no, ya no aparece |
