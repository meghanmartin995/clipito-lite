"""Punto de entrada de la API: `api.main:app`."""

import importlib
import os
import pkgutil
from types import ModuleType

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware

import api
from api.metrics import install_metrics, render_metrics
from api.sentry import init_sentry

_EXCLUDED = {"tests"}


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
    for info in pkgutil.iter_modules(package.__path__):
        if not info.ispkg or info.name in _EXCLUDED or info.name.startswith("_"):
            continue
        part = importlib.import_module(f"{package.__name__}.{info.name}")
        router = _router_of(part)
        if router is not None:
            app.include_router(router)


def allowed_origins() -> list[str]:
    raw = os.environ.get("ALLOWED_ORIGINS") or "http://localhost:5173"
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


def create_app() -> FastAPI:
    init_sentry(os.environ.get("SENTRY_DSN"))
    app = FastAPI(title="clipito-lite")
    install_metrics(app)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins(),
        allow_methods=["GET", "POST", "DELETE"],
        allow_headers=["Content-Type", "X-Client-Id", "X-Api-Key", "X-Sign-Token"],
    )

    @app.get("/healthz")
    def healthz() -> dict[str, str]:
        return {"status": "ok"}

    app.add_api_route(
        "/metrics", render_metrics, methods=["GET"], include_in_schema=False
    )
    include_parts(app)
    return app


app = create_app()
