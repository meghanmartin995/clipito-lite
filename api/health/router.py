"""`GET /healthz/details`: qué responde y qué está configurado, sin secretos ni cantidades.

`/healthz` sigue siendo el de siempre (lo llaman el monitor y Render). Este no llama al conversor,
para no despertarlo y gastar horas gratis: dice solo si la API tiene su URL.
"""

from __future__ import annotations

import os

from fastapi import APIRouter

from api import ask
from api.counters import database_status

router = APIRouter()


@router.get("/healthz/details")
def details() -> dict[str, object]:
    database = database_status(os.environ)
    return {
        "status": "degraded" if database == "unavailable" else "ok",
        # El commit desplegado, que pone Render; lo mira scripts/publish.py.
        "commit": os.environ.get("RENDER_GIT_COMMIT") or "unknown",
        # ok, unavailable o not_configured (sin DATABASE_URL o sin SIGN_STORE_KEY).
        "database": database,
        "counters": "postgres" if database == "ok" else "memory",
        "converter": "configured" if (os.environ.get("GOTENBERG_URL") or "").strip() else "not_configured",
        # ok, budget_exhausted o not_configured.
        "ai": ask.ai_status(),
        "topic_doubtful_month": ask.doubtful_this_month(),
    }
