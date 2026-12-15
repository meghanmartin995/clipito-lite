"""Caja de peticiones: convierte una petición en llamadas a herramientas.

Expone además `warm_up`, que `api/main.py` lanza en producción tras arrancar, y `ai_status` y
`doubtful_this_month`, que lee `/healthz/details`. Importan la raíz de composición al llamarse,
no al importar el paquete.
"""


def warm_up() -> None:
    """Carga en segundo plano lo pesado de la caja para que la primera petición no lo espere."""
    from api.ask.wiring import warm_up as run

    run()


def ai_status() -> str:
    """`ok`, `budget_exhausted` o `not_configured`, sin cantidades."""
    from api.ask.wiring import ai_status as status

    return status()


def doubtful_this_month() -> int:
    """Peticiones del mes que las reglas del filtro de tema no deciden."""
    from api.ask.wiring import doubtful_this_month as count

    return count()
