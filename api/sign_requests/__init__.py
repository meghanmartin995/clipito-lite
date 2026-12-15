"""Envíos a firmar y firmas por móvil: `/api/sign-requests`."""

from api.sign_requests.application import SignNotConfigured, SignStoreUnavailable
from api.sign_requests.router import router
from api.sign_requests.wiring import get_cleanup, get_use_cases

__all__ = [
    "SignNotConfigured",
    "SignStoreUnavailable",
    "delete_sent_files",
    "purge_expired",
    "purge_expired_if_due",
    "router",
]


def delete_sent_files(client_id: str) -> int:
    """Borra los envíos y las firmas por móvil creados con `client_id` y devuelve cuántos."""
    try:
        return get_use_cases().forget.forget(client_id)
    except SignNotConfigured:
        # Sin almacén configurado no hay nada guardado que borrar.
        return 0


def purge_expired() -> int | None:
    """Borra lo vencido ahora (al arrancar). Un fallo se registra; `None` si no se pudo."""
    return get_cleanup().run_now()


def purge_expired_if_due() -> int | None:
    """Borra lo vencido si pasó una hora desde la última limpieza; si no, no hace nada."""
    return get_cleanup().run_if_due()
