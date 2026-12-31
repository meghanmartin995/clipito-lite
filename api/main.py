"""Punto de entrada de la API: `api.main:app`."""

import asyncio
import hmac
import importlib
import logging
import os
import pkgutil
import threading
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from types import ModuleType

from fastapi import (
    APIRouter,
    BackgroundTasks,
    FastAPI,
    HTTPException,
    Request,
    Response,
)
from fastapi.middleware.cors import CORSMiddleware

import api
from api.counters import forget_old_days_if_due
from api.database_move import move_database_if_needed
from api.metrics import install_metrics, render_metrics
from api.sentry import init_sentry
from api.sign_requests import purge_expired, purge_expired_if_due
from api.sign_requests.wiring import is_production

_EXCLUDED = {"tests"}

logger = logging.getLogger(__name__)


def _router_of(part: ModuleType) -> APIRouter | None:
    router = getattr(part, "router", None)
    if isinstance(router, ModuleType):
        # `part.router` is the already-imported `router.py` submodule, not the APIRouter.
        router = getattr(router, "router", None)
    if router is None:
        try:
            module = importlib.import_module(f"{part.__name__}.router")
        except ModuleNotFoundError as error:
            if error.name != f"{part.__name__}.router":
                raise
            return None
        router = getattr(module, "router", None)
    return router if isinstance(router, APIRouter) else None


def include_parts(app: FastAPI, package: ModuleType = api) -> None:
    """Incluye el router de cada parte y apunta su `warm_up`, si lo expone, en `app.state.warm_ups`."""
    warm_ups = []
    for info in pkgutil.iter_modules(package.__path__):
        if not info.ispkg or info.name in _EXCLUDED or info.name.startswith("_"):
            continue
        part = importlib.import_module(f"{package.__name__}.{info.name}")
        router = _router_of(part)
        if router is not None:
            app.include_router(router)
        warm_up = getattr(part, "warm_up", None)
        if callable(warm_up):
            warm_ups.append(warm_up)
    app.state.warm_ups = warm_ups


def warm_up_parts(warm_ups: list) -> None:
    """Lanza en orden el `warm_up` de cada parte; uno que falla no para a los demás."""
    for warm_up in warm_ups:
        try:
            warm_up()
        except Exception:  # noqa: BLE001 - la petición lo reintentará y dirá su error
            # Sin el detalle: el de cada parte ya va a su log.
            logger.warning("No se pudo precargar %s", getattr(warm_up, "__module__", "una parte"))


def allowed_origins() -> list[str]:
    raw = os.environ.get("ALLOWED_ORIGINS") or "http://localhost:5173"
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


def prepare_database() -> None:
    """Traslada la base antigua si toca (api/database_move.py) y borra lo vencido."""
    move_database_if_needed(os.environ)
    purge_expired()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    # En segundo plano: el arranque no espera al almacén. `purge_expired` registra sus fallos.
    task = asyncio.get_running_loop().run_in_executor(None, prepare_database)
    if is_production(os.environ):
        # La API responde a `/healthz` sin esperar a Presidio, spaCy ni al SDK de Anthropic;
        # se cargan aquí, en un hilo, y la primera petición a la caja espera a esta carga.
        warm_ups = getattr(app.state, "warm_ups", [])
        threading.Thread(
            target=warm_up_parts, args=(warm_ups,), name="warm-up", daemon=True
        ).start()
    yield
    await task


def create_app() -> FastAPI:
    init_sentry(os.environ.get("SENTRY_DSN"))
    docs = os.environ.get("API_DOCS", "").strip().lower() == "true"
    app = FastAPI(
        title="clipito-lite",
        docs_url="/docs" if docs else None,
        redoc_url="/redoc" if docs else None,
        openapi_url="/openapi.json" if docs else None,
        lifespan=lifespan,
    )
    install_metrics(app)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins(),
        allow_methods=["GET", "POST", "DELETE"],
        allow_headers=["Content-Type", "X-Client-Id", "X-Api-Key", "X-Sign-Token"],
    )

    @app.get("/healthz")
    def healthz(background: BackgroundTasks) -> dict[str, str]:
        # Tras enviar la respuesta; `purge_expired_if_due` no repite antes de seis horas.
        background.add_task(purge_expired_if_due)
        # Como mucho una vez cada seis horas: borra los recuentos de días anteriores (api/counters).
        background.add_task(forget_old_days_if_due, os.environ)
        return {"status": "ok"}

    def metrics(request: Request) -> Response:
        token = os.environ.get("METRICS_TOKEN", "")
        if token:
            sent = request.headers.get("authorization", "")
            expected = f"Bearer {token}"
            if not hmac.compare_digest(sent.encode(), expected.encode()):
                raise HTTPException(status_code=401, detail="Unauthorized")
        return render_metrics()

    app.add_api_route("/metrics", metrics, methods=["GET"], include_in_schema=False)
    include_parts(app)
    return app


app = create_app()
