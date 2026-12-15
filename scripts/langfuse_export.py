"""Exporta de Langfuse las observaciones y las puntuaciones de un periodo.

Uso, desde la raíz del repositorio:

    python scripts/langfuse_export.py
    python scripts/langfuse_export.py --since 2026-12-07 --until 2026-12-14
    python scripts/langfuse_export.py --output ruta/export.json.gz

Lee Langfuse con `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` y `LANGFUSE_HOST`,
del entorno o del `.env` de la raíz. El periodo por defecto son los 7 días
completos anteriores a hoy (UTC); `--until` queda excluido. El fichero es un JSON
comprimido con gzip y solo lleva metadatos, por lista blanca: nunca el texto de
la petición, del documento ni de las llamadas de la IA, ni `userId`,
`sessionId` o `comment`.

Códigos de salida: 0 fichero escrito; 1 Langfuse falló; 2 faltan claves o el
periodo no es válido.
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import sys
import tempfile
import time
from collections.abc import Callable, MutableMapping
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ai_usage_report import (
    DEFAULT_LANGFUSE_HOST,
    EXIT_LANGFUSE,
    EXIT_OK,
    EXIT_USAGE,
    ROOT,
    SCORES_FALLBACK_CODES,
    SCORES_PAGE_LIMIT,
    LangfuseError,
    LangfuseReader,
    _iso,
    _metadata,
    load_env,
)

DEFAULT_DAYS = 7

OBSERVATION_KEYS = (
    "id",
    "traceId",
    "type",
    "name",
    "startTime",
    "endTime",
    "latency",
    "model",
    "usageDetails",
    "inputUsage",
    "outputUsage",
    "totalUsage",
    "costDetails",
    "totalCost",
)
METADATA_KEYS = ("prompt_version", "outcome", "latency_seconds")
EVENT_KEYS = ("guard", "reason", "source", "name", "index")
SCORE_KEYS = (
    "id",
    "traceId",
    "observationId",
    "name",
    "value",
    "dataType",
    "source",
    "timestamp",
)


def _events(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    return [
        {key: event[key] for key in EVENT_KEYS if key in event}
        for event in value
        if isinstance(event, dict)
    ]


def keep_observation(observation: dict[str, Any]) -> dict[str, Any]:
    """Deja solo los campos de la lista blanca; un campo que falta no se añade."""
    kept = {key: observation[key] for key in OBSERVATION_KEYS if key in observation}
    metadata = _metadata(observation)
    kept_metadata = {key: metadata[key] for key in METADATA_KEYS if key in metadata}
    if "events" in metadata:
        kept_metadata["events"] = _events(metadata["events"])
    if kept_metadata:
        kept["metadata"] = kept_metadata
    return kept


def keep_score(score: dict[str, Any]) -> dict[str, Any]:
    return {key: score[key] for key in SCORE_KEYS if key in score}


def find_scores(
    reader: LangfuseReader, since: datetime, until: datetime
) -> list[dict[str, Any]]:
    """Todas las puntuaciones del periodo; vuelve a la v2 si la v3 no existe."""
    params = {
        "fromTimestamp": _iso(since),
        "toTimestamp": _iso(until),
        "limit": SCORES_PAGE_LIMIT,
    }
    try:
        return reader._pages("/api/public/v3/scores", params)
    except LangfuseError as error:
        if error.status not in SCORES_FALLBACK_CODES:
            raise
    return reader._legacy_scores(params)


def build_export(
    observations: list[dict[str, Any]],
    scores: list[dict[str, Any]],
    since: date,
    until: date,
    generated_at: datetime,
) -> dict[str, Any]:
    return {
        "since": since.isoformat(),
        "until": until.isoformat(),
        "generated_at": generated_at.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "observations": [keep_observation(item) for item in observations],
        "scores": [keep_score(item) for item in scores],
    }


def write_gzip(path: Path, data: dict[str, Any]) -> None:
    """Escribe en un temporal junto a `path` y lo renombra al terminar."""
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temp_name = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    os.close(handle)
    temp = Path(temp_name)
    try:
        with gzip.open(temp, "wt", encoding="utf-8") as stream:
            json.dump(data, stream, ensure_ascii=False)
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def main(
    argv: list[str] | None = None,
    environ: MutableMapping[str, str] | None = None,
    client: httpx.Client | None = None,
    now: datetime | None = None,
    sleep: Callable[[float], None] = time.sleep,
) -> int:
    environ = os.environ if environ is None else environ
    now = now or datetime.now(UTC)
    parser = argparse.ArgumentParser(
        description="Exporta de Langfuse observaciones y puntuaciones, solo metadatos."
    )
    parser.add_argument("--since", default=None, help="primer día, AAAA-MM-DD")
    parser.add_argument(
        "--until",
        default=None,
        help="día final excluido, AAAA-MM-DD (por defecto, hoy)",
    )
    parser.add_argument("--output", default=None, help="fichero .json.gz de salida")
    try:
        args = parser.parse_args(argv)
    except SystemExit as exit_:
        return EXIT_USAGE if exit_.code else EXIT_OK

    try:
        until = (
            date.fromisoformat(args.until) if args.until else now.astimezone(UTC).date()
        )
        since = (
            date.fromisoformat(args.since)
            if args.since
            else until - timedelta(days=DEFAULT_DAYS)
        )
    except ValueError:
        print("Fecha no válida: usa el formato AAAA-MM-DD.", file=sys.stderr)
        return EXIT_USAGE
    if since >= until:
        print("--since debe ser anterior a --until.", file=sys.stderr)
        return EXIT_USAGE

    load_env(ROOT / ".env", environ)
    for name in ("LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY"):
        if not environ.get(name, "").strip():
            print(f"Falta la variable {name} en el entorno y en .env.", file=sys.stderr)
            return EXIT_USAGE

    reader = LangfuseReader(
        environ.get("LANGFUSE_HOST", "").strip() or DEFAULT_LANGFUSE_HOST,
        environ["LANGFUSE_PUBLIC_KEY"].strip(),
        environ["LANGFUSE_SECRET_KEY"].strip(),
        client=client,
        sleep=sleep,
    )
    start = datetime.combine(since, datetime.min.time(), tzinfo=UTC)
    end = datetime.combine(until, datetime.min.time(), tzinfo=UTC)
    try:
        observations = reader.find_observations(start, end)
        scores = find_scores(reader, start, end)
    except LangfuseError as error:
        print(str(error), file=sys.stderr)
        return EXIT_LANGFUSE

    export = build_export(observations, scores, since, until, now)
    output = Path(args.output or f"langfuse-export-{since}_{until}.json.gz")
    try:
        write_gzip(output, export)
    except OSError as error:
        print(f"No se pudo escribir {output}: {type(error).__name__}.", file=sys.stderr)
        return EXIT_LANGFUSE
    print(
        f"Periodo {since} a {until}: {len(export['observations'])} observaciones "
        f"y {len(export['scores'])} puntuaciones en {output}."
    )
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
