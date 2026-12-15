"""`DELETE /api/me`: borra los envíos de quien llama, identificado por `X-Client-Id`.

Las trazas de la caja de un navegador no llevan su id, así que no hay nada que borrar en Langfuse.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Header, HTTPException

from api.sign_requests import SignStoreUnavailable, delete_sent_files

router = APIRouter()


@router.delete("/api/me")
def delete_me(x_client_id: Annotated[str | None, Header()] = None) -> dict[str, int]:
    """Borra los envíos y las firmas por móvil del id y dice cuántos.

    El borrado es una sola operación del almacén: si falla, no se ha borrado nada, y no
    hay ningún paso después que pueda fallar.
    """
    client_id = (x_client_id or "").strip()
    if not client_id:
        raise HTTPException(status_code=400, detail="Falta la cabecera X-Client-Id")
    try:
        deleted = delete_sent_files(client_id)
    except SignStoreUnavailable as error:
        raise HTTPException(
            status_code=502, detail="No se pudieron borrar los envíos"
        ) from error
    return {"deleted": deleted}
