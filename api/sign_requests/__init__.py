"""Envíos a firmar y firmas por móvil: `/api/sign-requests`."""

from api.sign_requests.application import SignStoreUnavailable
from api.sign_requests.router import router
from api.sign_requests.wiring import get_use_cases

__all__ = ["SignStoreUnavailable", "delete_sent_files", "router"]


def delete_sent_files(client_id: str) -> int:
    """Borra los envíos y las firmas por móvil creados con `client_id` y devuelve cuántos."""
    return get_use_cases().forget.forget(client_id)
