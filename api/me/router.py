"""`DELETE /api/me`: borra los datos de quien llama, identificado por `X-Client-Id`."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException

from api.me.langfuse import LangfuseClient, LangfuseError, get_langfuse_client
from api.sign_requests import SignStoreUnavailable, delete_sent_files

router = APIRouter()


@router.delete("/api/me")
def delete_me(
    client: Annotated[LangfuseClient | None, Depends(get_langfuse_client)],
    x_client_id: Annotated[str | None, Header()] = None,
) -> dict[str, int]:
    client_id = (x_client_id or "").strip()
    if not client_id:
        raise HTTPException(status_code=400, detail="Falta la cabecera X-Client-Id")
    try:
        delete_sent_files(client_id)
    except SignStoreUnavailable as error:
        raise HTTPException(
            status_code=502, detail="No se pudieron borrar los envíos"
        ) from error
    if client is None:
        return {"deleted": 0}
    try:
        trace_ids = client.list_trace_ids(client_id)
        client.delete_traces(trace_ids)
    except LangfuseError as error:
        raise HTTPException(status_code=502, detail="No se pudieron borrar las trazas") from error
    return {"deleted": len(trace_ids)}
