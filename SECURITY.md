# Seguridad

## Avisar de un fallo

Si encuentras un fallo de seguridad, no abras una issue pública. Usa el aviso privado de GitHub: pestaña **Security → Report a vulnerability** de este repositorio. Responderemos en un máximo de 7 días.

## Qué cubre

- La web (https://lite.clipito.app) y la API (`api/`).
- Los guardrails de la caja de peticiones: enmascarado de datos personales, filtro de tema e inyección y validación de la salida.
- Cómo se tratan las claves: la clave propia de Anthropic que pone una persona va en cada petición y no se guarda en el servidor, ni llega a Langfuse ni a Sentry.

El modelo de amenazas, con el OWASP Top 10 para LLM, está en [docs/security.md](docs/security.md).
