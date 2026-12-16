"""Envíos a firmar y firmas por móvil: `/api/sign-requests`."""

import logging

from api.sign_requests.application import SignNotConfigured, SignStoreUnavailable
from api.sign_requests.code_wiring import get_code_cases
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

logger = logging.getLogger(__name__)


def delete_sent_files(client_id: str) -> int:
    """Borra los envíos y las firmas por móvil creados con `client_id` y devuelve cuántos."""
    try:
        removed = get_use_cases().forget.forget(client_id)
    except SignNotConfigured:
        # Sin almacén configurado no hay nada guardado que borrar.
        return 0
    _codes(lambda codes: codes.forget.forget(client_id))
    return removed


def purge_expired() -> int | None:
    """Borra lo vencido ahora (al arrancar). Un fallo se registra; `None` si no se pudo."""
    removed = get_cleanup().run_now()
    _codes(lambda codes: codes.forget.forget_expired())
    return removed


def purge_expired_if_due() -> int | None:
    """Borra lo vencido si pasó una hora desde la última limpieza; si no, no hace nada."""
    removed = get_cleanup().run_if_due()
    if removed is not None:
        _codes(lambda codes: codes.forget.forget_expired())
    return removed


def _codes(forget) -> None:
    """Borra también los códigos para firmar (su tabla aparte); un fallo se registra y no sale."""
    try:
        forget(get_code_cases())
    except SignNotConfigured:
        return
    except Exception as error:  # noqa: BLE001 - borrar códigos nunca debe tumbar /healthz ni /api/me
        logger.warning("No se pudieron borrar los códigos (%s)", type(error).__name__)
