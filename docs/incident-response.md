# Respuesta a incidentes

Un único procedimiento para dos tipos de incidente de Clipito Lite: los incidentes graves de la IA y las violaciones de la seguridad de los datos personales. Dice qué cuenta como cada uno, quién actúa, en qué plazos y qué se deja escrito.

La parte del AI Act es una buena práctica voluntaria: el art. 73 solo obliga a los sistemas de alto riesgo, y Clipito Lite es de riesgo limitado ([ai-act.md](ai-act.md)); el art. 95.1 permite aplicarlo de forma voluntaria. La parte del RGPD se aplica siempre que haya datos personales afectados.

## Cómo llega un incidente

- **Aviso privado de seguridad:** quien encuentra un fallo lo cuenta por **Security → Report a vulnerability** del repositorio, como dice [SECURITY.md](../SECURITY.md), y no en una issue pública.
- **Issue `Caída`:** el monitor la abre o la comenta cuando la API o la web no responden ([operations.md](operations.md#si-llega-una-issue-caída)).

## Qué es un incidente grave

Un incidente o fallo de la IA que, directa o indirectamente, causa alguna de estas cosas (AI Act 3.49):

1. la muerte de una persona o un daño grave a su salud;
2. una alteración grave e irreversible de la gestión o el funcionamiento de una infraestructura crítica;
3. el incumplimiento de obligaciones del Derecho de la Unión que protegen los derechos fundamentales;
4. un daño grave a la propiedad o al medio ambiente.

Plazos que se toman como referencia, contados desde que se tiene constancia del incidente (AI Act 73):

| Caso | Plazo |
|---|---|
| En general | 15 días |
| Incumplimiento generalizado, o alteración de una infraestructura crítica (punto 2) | 2 días |
| Muerte de una persona | 10 días |

Si no se tiene toda la información dentro del plazo, se escribe un primer informe incompleto y se completa después.

## Qué es una violación de la seguridad de los datos

Un fallo de seguridad que destruye, pierde o altera datos personales, o que permite comunicarlos o acceder a ellos sin autorización, sea por accidente o de forma ilícita (RGPD 4.12). Por ejemplo, una clave de Langfuse filtrada que deja leer las trazas.

- **Notificación a la AEPD:** sin dilación indebida y, si es posible, en 72 horas desde que se tiene constancia, salvo que sea improbable que la violación suponga un riesgo para los derechos y libertades de las personas. Si se notifica más tarde, se explica el motivo del retraso (RGPD 33.1).
- **Contenido mínimo** (RGPD 33.3): qué pasó, con las categorías y el número aproximado de personas y de registros afectados; un punto de contacto; las consecuencias probables; y las medidas tomadas o propuestas para remediarla y reducir sus efectos.
- **Por partes:** si no se tiene todo a la vez, se envía lo que hay y el resto después, sin dilación indebida (RGPD 33.4).
- **Comunicación a las personas afectadas:** si es probable un alto riesgo para ellas, se les avisa sin dilación indebida, en lenguaje claro (RGPD 34).
- **Registro:** toda violación se documenta con sus hechos, sus efectos y las medidas tomadas, aunque no se notifique (RGPD 33.5).

## Quién actúa

- **El proyecto**, como responsable del tratamiento, decide, notifica y documenta. La persona responsable del proyecto lleva cada paso.
- **Los encargados** (Anthropic, Render, Langfuse, Sentry y Netlify, según [dpia.md](dpia.md)) avisan al proyecto sin dilación indebida cuando tienen constancia de una violación (RGPD 33.2).

## Pasos

1. **Contener.** Parar el daño: volver atrás el último despliegue, revocar y cambiar la clave afectada ([operations.md](operations.md#variables-y-secretos)) o quitar el acceso.
2. **Clasificar.** Decidir si es un incidente grave, una violación de la seguridad de los datos, las dos cosas o ninguna, con las definiciones de arriba. Anotar la hora en que se tuvo constancia: los plazos cuentan desde ahí.
3. **Documentar.** Rellenar la plantilla de abajo. Si lleva datos personales, se guarda fuera de las issues públicas del repositorio.
4. **Notificar**, si toca y dentro de plazo.
5. **Revisar los riesgos** de [risk-management.md](risk-management.md) con lo aprendido.

## Plantilla

```md
## Incidente AAAA-MM-DD

- Fecha y hora del incidente:
- Fecha y hora en que se tuvo constancia:
- Cómo llegó: aviso privado / issue Caída / otro
- Tipo: incidente grave (AI Act 3.49) / violación de la seguridad de los datos (RGPD 33) / los dos / ninguno
- Qué pasó:
- Datos afectados (categorías y número aproximado de registros):
- Personas afectadas (categorías y número aproximado):
- Consecuencias:
- Medidas tomadas:
- Medidas propuestas:
- ¿Se notifica? Sí / No, y por qué
- A quién y cuándo (AEPD, personas afectadas):
- Motivo del retraso, si pasa de 72 horas:
- Riesgos revisados en risk-management.md:
```
