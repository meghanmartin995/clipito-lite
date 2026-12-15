"""Cliente mínimo de la API pública de Langfuse, con `urllib` y sin dependencias."""

from __future__ import annotations

import base64
import json
import os
import urllib.error
import urllib.parse
import urllib.request

DEFAULT_HOST = "https://cloud.langfuse.com"
PAGE_SIZE = 1000
BATCH_SIZE = 100
TIMEOUT_SECONDS = 15


class LangfuseError(Exception):
    """Fallo al hablar con Langfuse. El mensaje no lleva claves ni respuestas."""


class LangfuseClient:
    def __init__(self, host: str, public_key: str, secret_key: str) -> None:
        self._host = host.rstrip("/")
        token = base64.b64encode(f"{public_key}:{secret_key}".encode()).decode()
        self._auth = f"Basic {token}"

    def _request(self, method: str, path: str, body: dict | None = None) -> dict:
        data = json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(
            f"{self._host}{path}",
            data=data,
            method=method,
            headers={"Authorization": self._auth, "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
                raw = response.read()
        except urllib.error.HTTPError as error:
            raise LangfuseError(f"Langfuse respondió {error.code}") from error
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            raise LangfuseError("No se pudo contactar con Langfuse") from error
        try:
            return json.loads(raw) if raw else {}
        except ValueError as error:
            raise LangfuseError("Langfuse devolvió una respuesta no válida") from error

    def list_trace_ids(self, user_id: str) -> list[str]:
        """Ids únicos de las trazas del usuario, en orden de aparición.

        Recorre las observaciones del usuario con el cursor de la API v2.
        """
        ids: dict[str, None] = {}
        cursor = ""
        while True:
            params = {"userId": user_id, "fields": "core", "limit": PAGE_SIZE}
            if cursor:
                params["cursor"] = cursor
            payload = self._request("GET", f"/api/public/v2/observations?{urllib.parse.urlencode(params)}")
            for row in payload.get("data") or []:
                trace_id = row.get("traceId")
                if trace_id:
                    ids.setdefault(trace_id)
            cursor = (payload.get("meta") or {}).get("cursor") or ""
            if not cursor:
                return list(ids)

    def delete_traces(self, trace_ids: list[str]) -> None:
        """Borra las trazas por lotes."""
        for start in range(0, len(trace_ids), BATCH_SIZE):
            batch = trace_ids[start : start + BATCH_SIZE]
            self._request("DELETE", "/api/public/traces", {"traceIds": batch})


def get_langfuse_client() -> LangfuseClient | None:
    """Cliente según el entorno, o `None` si faltan las claves."""
    public_key = os.environ.get("LANGFUSE_PUBLIC_KEY")
    secret_key = os.environ.get("LANGFUSE_SECRET_KEY")
    if not public_key or not secret_key:
        return None
    return LangfuseClient(os.environ.get("LANGFUSE_HOST") or DEFAULT_HOST, public_key, secret_key)
