"""Caso de uso de la caja de peticiones y los puertos que necesita."""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import date
from typing import Any, Protocol, TypeVar

from api.ask.domain import (
    BLOCKED_MESSAGE,
    DEFAULT_MODEL_CHOICE,
    MAX_TRANSLATION_CHARS,
    MONTHLY_BUDGET_USD,
    AddedItem,
    AskCommand,
    AskError,
    DailyLimits,
    DailyUsage,
    HistoryTurn,
    PageText,
    SpendRepository,
    UsageRepository,
    actions_limit_reached,
    ask_for_signature,
    budget_exhausted,
    clip_answers,
    defers_to_history,
    drop_unnamed_details,
    is_answer_only,
    is_blocked_message,
    is_budget_exhausted,
    is_fixed_answer,
    is_limit_reached,
    is_question_limit_reached,
    limit_reached,
    model_for,
    month_of,
    not_found_answer,
    plan_by_rules,
    restore_markers,
    restore_translation,
    text_reply_as_answer,
    too_many_steps_answer,
    translation_source,
)

# Lo que el modelo deja ver mientras responde (#216), para la web en streaming:
# `{"type": "step", "name": ...}` cuando empieza una llamada a una herramienta y
# `{"type": "text", "text": ...}` con el borrador de la respuesta hasta ese momento.
# Son avances: la web solo ejecuta las llamadas validadas que llegan al final.
ModelEvent = dict[str, Any]
OnEvent = Callable[[ModelEvent], None]

# Motivo con el que el guardrail de salida descarta un plan de más de `max_steps` pasos.
TOO_MANY_STEPS = "too_many_steps"

__all__ = [
    "ActionModel",
    "AddedItem",
    "AnswerAsk",
    "AskAnswer",
    "AskCommand",
    "AskError",
    "AskMetrics",
    "AskTrace",
    "Clock",
    "DocumentTranslator",
    "Guards",
    "HistoryTurn",
    "ModelBudgetExhausted",
    "ModelKeyRejected",
    "ModelRateLimited",
    "ModelReply",
    "ModelUnavailable",
    "PageText",
    "Tracer",
    "TranslationReply",
]

logger = logging.getLogger(__name__)

_SEPARATOR_MARK = "␞"
# Llamadas de la ruta de reglas que necesitan el documento enmascarado (`_mask_for_rules`).
_NEEDS_DOCUMENT = frozenset({"answer", "translate", "send", "set_detail"})
_SEPARATOR = f"\n{_SEPARATOR_MARK}\n"


class ModelUnavailable(Exception):
    """El modelo no responde, falla o falta su clave."""


class ModelKeyRejected(ModelUnavailable):
    """El servicio del modelo rechaza la clave que recibió."""


class ModelBudgetExhausted(ModelUnavailable):
    """El servicio del modelo dice que no hay crédito o que se llegó al límite de gasto."""


class ModelRateLimited(ModelBudgetExhausted):
    """429 sin `retry-after`: puede ser el límite de gasto del workspace o uno de velocidad."""


# Pausa de la caja con la clave del servidor tras un error de crédito o de límite de Anthropic.
# Siempre caduca: después, la siguiente petición vuelve a probar el modelo, sin reiniciar la API.
# Un 429 sin `retry-after` pausa 15 s, y el doble en cada 429 seguido, hasta 2 minutos; un
# aviso de que no hay crédito o de que se llegó al límite de gasto pausa 10 minutos.
RATE_LIMIT_PAUSE_SECONDS = 15.0
RATE_LIMIT_PAUSE_MAX_SECONDS = 120.0
NO_CREDIT_PAUSE_SECONDS = 600.0


class ProviderPause:
    """Hasta cuándo no se llama al modelo con la clave del servidor, en segundos del reloj monótono."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._until = float("-inf")
        self._streak = 0

    def active(self, now: float) -> bool:
        with self._lock:
            return now < self._until

    def start(self, now: float, rate_limited: bool) -> float:
        """Empieza una pausa y devuelve cuántos segundos dura."""
        with self._lock:
            if rate_limited:
                self._streak += 1
                seconds = min(
                    RATE_LIMIT_PAUSE_SECONDS * 2 ** (self._streak - 1),
                    RATE_LIMIT_PAUSE_MAX_SECONDS,
                )
            else:
                seconds = NO_CREDIT_PAUSE_SECONDS
            self._until = now + seconds
            return seconds

    def answered(self) -> None:
        """El modelo respondió: el siguiente 429 vuelve a empezar por la pausa corta."""
        with self._lock:
            self._streak = 0


@dataclass(frozen=True)
class ModelReply:
    tool_calls: list[dict[str, Any]]
    text: str = ""
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_input_tokens: int = 0
    cache_creation_input_tokens: int = 0
    cost: float = 0.0
    model: str = ""
    prompt_version: str = ""


@dataclass(frozen=True)
class TranslationReply:
    text: str
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_input_tokens: int = 0
    cache_creation_input_tokens: int = 0
    cost: float = 0.0
    model: str = ""


_Reply = TypeVar("_Reply", ModelReply, TranslationReply)


@dataclass(frozen=True)
class AskAnswer:
    blocked: bool
    message: str | None
    tool_calls: list[dict[str, Any]]
    trace_id: str | None = None
    model: str | None = None
    translation: dict[str, Any] | None = None
    route: str | None = None


@dataclass
class AskTrace:
    client_id: str
    request: str
    page_text: str
    outcome: str
    latency_seconds: float
    model_tool_calls: list[dict[str, Any]] = field(default_factory=list)
    valid_tool_calls: list[dict[str, Any]] = field(default_factory=list)
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_input_tokens: int = 0
    cache_creation_input_tokens: int = 0
    cost: float = 0.0
    model: str = ""
    prompt_version: str = ""
    route: str = ""
    events: list[dict[str, Any]] = field(default_factory=list)
    pages_sent: list[int] = field(default_factory=list)
    # La conversación enmascarada que vio el modelo (#211): `{request, result}` por turno y
    # el resumen de los turnos más antiguos.
    history: list[dict[str, str]] = field(default_factory=list)
    history_summary: str = ""
    # Modelo que pidió la persona (`sonnet` o `haiku`); `model` es el que respondió.
    model_choice: str = ""
    # Segundos hasta el primer avance visible (un paso o texto); `None` sin streaming.
    first_event_seconds: float | None = None


class Guards(Protocol):
    def mask(self, text: str) -> tuple[str, dict[str, str]]: ...

    def check(
        self, request: str, history: Sequence[tuple[str, str]] = ()
    ) -> dict: ...

    def validate(
        self, tool_calls: list, page_count: int
    ) -> tuple[list[dict], list[dict]]: ...

    def check_answer(self, request: str, text: str, document: str) -> str | None: ...

    def check_quotes(
        self, request: str, evidence: list[dict] | None, document: str
    ) -> tuple[str | None, list[dict]]: ...


class ActionModel(Protocol):
    @property
    def prompt_version(self) -> str: ...

    def plan(
        self,
        request: str,
        page_text: str,
        page_count: int,
        has_signature: bool | None = None,
        extra_text: str = "",
        items: Sequence[AddedItem] | None = None,
        history: Sequence[HistoryTurn] = (),
        history_summary: str = "",
        on_event: OnEvent | None = None,
        language: str = "",
    ) -> ModelReply: ...


class DocumentTranslator(Protocol):
    def translate(self, text: str, language: str) -> TranslationReply: ...


class Tracer(Protocol):
    def record(self, trace: AskTrace) -> str | None: ...


class AskMetrics(Protocol):
    def count(self, outcome: str) -> None: ...

    def guard_event(self, guard: str, reason: str) -> None: ...

    def latency(self, seconds: float) -> None: ...

    def tokens_and_cost(
        self,
        input_tokens: int,
        output_tokens: int,
        cost: float,
        cache_read_tokens: int = 0,
        cache_write_tokens: int = 0,
    ) -> None: ...


class Clock(Protocol):
    def today(self) -> date: ...

    def elapsed(self) -> float: ...


class AnswerAsk:
    def __init__(
        self,
        guards: Guards,
        model: ActionModel,
        usage: UsageRepository,
        tracer: Tracer,
        metrics: AskMetrics,
        clock: Clock,
        limits: DailyLimits | None = None,
        spend: SpendRepository | None = None,
        budget: float | None = None,
        translator: DocumentTranslator | None = None,
        models: Mapping[str, ActionModel] | None = None,
    ) -> None:
        """`models` son los modelos que la persona elige, por nombre (`sonnet`, `haiku`);
        sin ellos, responde siempre `model`."""
        self._translator = translator
        self._models = dict(models or {})
        self._usage_lock = threading.Lock()
        self._guards = guards
        self._model = model
        self._usage = usage
        self._tracer = tracer
        self._metrics = metrics
        self._clock = clock
        self._limits = limits if limits is not None else DailyLimits()
        self._spend = spend
        self._budget = budget if budget is not None else MONTHLY_BUDGET_USD
        self._pause = ProviderPause()

    def is_paused(self) -> bool:
        """Dice si la caja está en pausa por un error de crédito o de límite del modelo."""
        return self._pause.active(self._clock.elapsed())

    def answer(self, command: AskCommand, on_event: OnEvent | None = None) -> AskAnswer:
        """Responde a la petición. Con `on_event`, avisa de cada avance del modelo mientras
        responde; la respuesta validada es siempre la que devuelve."""
        started = self._clock.elapsed()
        day = self._clock.today()
        usage = self._usage.find(day, command.client_id, command.ip)
        if self._is_over_limit(usage) and not self._may_plan_by_rules(command):
            # Sin Presidio ni traza: la petición solo cuenta en las métricas. Una orden que
            # puede ir por la ruta de reglas sigue: no llama al modelo y no cuenta (#136).
            self._metrics.count("limited")
            self._metrics.latency(self._clock.elapsed() - started)
            raise limit_reached()
        masked, mapping = self._mask_for_rules(command) or self._mask(command)
        trace = AskTrace(
            client_id=command.client_id,
            request=masked.request,
            page_text=masked.document_text,
            outcome="ok",
            latency_seconds=0.0,
            prompt_version=self._model.prompt_version,
            pages_sent=list(command.pages_sent),
            history=[
                {"request": turn.request, "result": turn.result}
                for turn in masked.history
            ],
            history_summary=masked.history_summary,
        )
        events = None
        if on_event is not None:
            events = self._visible_events(command, mapping, trace, started, on_event)
        try:
            answer = self._run(command, masked, mapping, trace, events)
        finally:
            trace.latency_seconds = self._clock.elapsed() - started
            self._metrics.count(trace.outcome)
            self._metrics.latency(trace.latency_seconds)
            trace_id = self._record_trace(trace)
        return replace(answer, trace_id=trace_id)

    def _visible_events(
        self,
        command: AskCommand,
        mapping: dict[str, str],
        trace: AskTrace,
        started: float,
        on_event: OnEvent,
    ) -> OnEvent:
        """Avisos del modelo para la web: el borrador sin marcadores, con las mismas reglas
        que la respuesta final, y la hora del primero en la traza."""

        def forward(event: ModelEvent) -> None:
            if trace.first_event_seconds is None:
                trace.first_event_seconds = self._clock.elapsed() - started
            if event.get("type") == "text":
                draft = {
                    "name": "answer",
                    "input": {"text": str(event.get("text", ""))},
                }
                text = restore_markers([draft], mapping, command.request)[0]["input"][
                    "text"
                ]
                event = {"type": "text", "text": text}
            try:
                on_event(event)
            except Exception:  # noqa: BLE001 - un aviso perdido no cambia la respuesta
                logger.warning("No se pudo enviar un avance de la respuesta")

        return forward

    def _is_over_limit(self, usage: DailyUsage) -> bool:
        actions_left = not is_limit_reached(usage, self._limits)
        return usage.app >= self._limits.app or (
            not actions_left and is_question_limit_reached(usage, self._limits)
        )

    @staticmethod
    def _may_plan_by_rules(command: AskCommand) -> bool:
        """Dice si la ruta de reglas puede planear el texto sin enmascarar. Decide el texto
        enmascarado: con un dato personal enmascarado, la petición va al modelo y la para
        la comprobación del límite con cerrojo."""
        request = command.request.replace(_SEPARATOR_MARK, "")
        if defers_to_history(request, command.has_history):
            return False
        return (
            plan_by_rules(
                request, command.page_count, command.has_signature, command.items
            )
            is not None
        )

    def _mask_for_rules(
        self, command: AskCommand
    ) -> tuple[AskCommand, dict[str, str]] | None:
        """Solo la petición enmascarada, sin el documento, si la ruta de reglas la planea
        sin el documento; si no, `None` (#212).

        Enmascarar el documento es lo más lento de la ruta de reglas en Render, y una orden
        de páginas, firma o fecha no lo usa. Quedan fuera las respuestas, que pasan por los
        controles con el documento, traducir, que lo manda entero, y enviar y cambiar un
        dato, cuyo nombre o valor el documento ayuda a enmascarar en la traza."""
        if not self._may_plan_by_rules(command):
            return None
        request, mapping = self._guards.mask(command.request.replace(_SEPARATOR_MARK, ""))
        plan = plan_by_rules(
            request, command.page_count, command.has_signature, command.items
        )
        if plan is None or any(call.get("name") in _NEEDS_DOCUMENT for call in plan):
            return None
        return command.with_texts(request, "", "", ""), mapping

    def _mask(self, command: AskCommand) -> tuple[AskCommand, dict[str, str]]:
        # Un solo mapa por petición: se enmascaran juntos para que los marcadores no choquen.
        # El documento va delante: sus marcadores no dependen de la petición, y el mismo
        # documento da el mismo texto en cada petición, que es lo que lee la caché. Detrás,
        # la conversación (#211), que llega ya enmascarada de la web (esto es la red), antes
        # de las páginas elegidas y la petición: así sus marcadores tampoco cambian entre
        # peticiones y la caché de la conversación sigue valiendo.
        whole = command.whole_text if command.translate_on_server else ""
        texts = [command.page_text, command.history_summary]
        for turn in command.history:
            texts.extend((turn.request, turn.result))
        texts.extend((command.extra_text, command.request, whole))
        joined, mapping = self._guards.mask(
            _SEPARATOR.join(text.replace(_SEPARATOR_MARK, "") for text in texts)
        )
        page_text, summary, *turns, extra_text, request, whole = joined.split(
            _SEPARATOR
        )
        history = [
            HistoryTurn(turns[i], turns[i + 1]) for i in range(0, len(turns) - 1, 2)
        ]
        return (
            command.with_texts(
                request, page_text, extra_text, whole, history, summary
            ),
            mapping,
        )

    def _run(
        self,
        command: AskCommand,
        masked: AskCommand,
        mapping: dict[str, str],
        trace: AskTrace,
        on_event: OnEvent | None = None,
    ) -> AskAnswer:
        day = self._clock.today()
        month = month_of(day)
        # La conversación es dato de la web, no de fiar: el filtro la mira también (#211).
        verdict = self._guards.check(
            masked.request,
            history=[
                *([("", masked.history_summary)] if masked.history_summary else []),
                *((turn.request, turn.result) for turn in masked.history),
            ],
        )
        if not verdict.get("allowed"):
            reason = str(verdict.get("reason", ""))
            trace.outcome = "blocked"
            trace.events.append(
                {"guard": "topic", "reason": reason, "source": verdict.get("source")}
            )
            self._metrics.guard_event("topic", reason)
            return AskAnswer(blocked=True, message=BLOCKED_MESSAGE, tool_calls=[])

        # Solo cuenta lo que llega al modelo (#136). Una orden que planean las reglas no lo
        # llama ni cuesta nada: no pasa por el presupuesto, la pausa ni los límites del día.
        # Una continuación («sí, hazlo», «la otra página») con conversación va al modelo.
        by_rules = (
            None
            if defers_to_history(masked.request, masked.has_history)
            else plan_by_rules(
                masked.request,
                command.page_count,
                command.has_signature,
                command.items,
            )
        )
        actions_left = True
        if by_rules is None:
            if self._spend is not None and (
                self.is_paused()
                or is_budget_exhausted(self._spend.find(month), self._budget)
            ):
                trace.outcome = "budget"
                raise budget_exhausted()
            actions_left = self._count(command, day, trace)
        reply = self._plan(command, masked, trace, month, by_rules, on_event)
        trace.model_tool_calls = reply.tool_calls
        trace.model = reply.model
        trace.prompt_version = reply.prompt_version

        # Sin uso forzado de herramientas (Sonnet), el modelo puede responder solo con
        # texto: cuenta como `answer` y pasa por los mismos chequeos.
        planned = text_reply_as_answer(reply.tool_calls, reply.text)
        if planned is not reply.tool_calls:
            trace.events.append({"guard": "output", "reason": "text_as_answer"})
        valid, dropped = self._guards.validate(
            clip_answers(planned), command.page_count
        )
        valid, unnamed = drop_unnamed_details(valid, masked.request)
        valid = ask_for_signature(valid, masked.request, command.has_signature)
        dropped = [*dropped, *unnamed]
        for item in dropped:
            reason = str(item.get("reason", ""))
            trace.events.append({"guard": "output", **item})
            self._metrics.guard_event("output", reason)
        trace.valid_tool_calls = valid

        if not actions_left and not is_answer_only(valid):
            trace.outcome = "limited"
            raise actions_limit_reached()

        if any(item.get("reason") == TOO_MANY_STEPS for item in dropped):
            # El guardrail descarta el plan entero; la persona recibe por qué.
            refusal = [too_many_steps_answer()]
            trace.valid_tool_calls = refusal
            return AskAnswer(
                blocked=False,
                message=None,
                tool_calls=refusal,
                model=reply.model or None,
                route=trace.route,
            )

        for index, call in enumerate(valid):
            if call.get("name") == "answer" and self._is_off_topic(masked, call):
                trace.outcome = "blocked"
                trace.events.append(
                    {
                        "guard": "output",
                        "reason": "off_topic",
                        "index": index,
                        "name": "answer",
                    }
                )
                self._metrics.guard_event("output", "off_topic")
                return AskAnswer(
                    blocked=True,
                    message=BLOCKED_MESSAGE,
                    tool_calls=[],
                    route=trace.route,
                )

        valid = self._check_quotes(masked, valid, trace)
        trace.valid_tool_calls = valid

        translation = None
        language = self._translate_language(valid)
        if command.translate_on_server and self._translator and language:
            translation = self._translate(
                self._translator, masked, language, trace, month
            )

        # La traza ya tiene el texto enmascarado; al navegador vuelve sin marcadores.
        if translation is not None:
            translation = {
                **translation,
                "text": restore_translation(str(translation["text"]), mapping),
            }
        return AskAnswer(
            blocked=False,
            message=None,
            tool_calls=restore_markers(valid, mapping, command.request),
            model=reply.model or None,
            translation=translation,
            route=trace.route,
        )

    def _count(self, command: AskCommand, day: date, trace: AskTrace) -> bool:
        """Comprueba y registra una petición que va al modelo; dice si le quedan acciones.

        Comprobar y registrar es atómico: otra petición pudo llenar el hueco."""
        with self._usage_lock:
            usage = self._usage.find(day, command.client_id, command.ip)
            actions_left = not is_limit_reached(usage, self._limits)
            if self._is_over_limit(usage):
                trace.outcome = "limited"
                raise limit_reached()
            if actions_left:
                self._usage.record(day, command.client_id, command.ip)
            else:
                self._usage.record_question(day, command.client_id, command.ip)
        return actions_left

    def _plan(
        self,
        command: AskCommand,
        masked: AskCommand,
        trace: AskTrace,
        month: date,
        by_rules: list[dict[str, Any]] | None,
        on_event: OnEvent | None = None,
    ) -> ModelReply:
        """Plan de la ruta de reglas si ya lo hay (`by_rules`); si no, el del modelo."""
        if by_rules is not None:
            trace.route = "rules"
            return ModelReply(
                tool_calls=by_rules, prompt_version=self._model.prompt_version
            )
        trace.route = "llm"
        model = self._choose_model(command, month, trace)
        # Solo con avisos: los modelos que no hacen streaming no reciben el argumento.
        extra: dict[str, Any] = {} if on_event is None else {"on_event": on_event}
        # Solo con idioma del chat: los modelos que no lo leen no reciben el argumento.
        if command.language:
            extra["language"] = command.language
        return self._call_model(
            trace,
            month,
            lambda: model.plan(
                masked.request,
                masked.page_text,
                command.page_count,
                command.has_signature,
                extra_text=masked.extra_text,
                items=command.items,
                history=masked.history,
                history_summary=masked.history_summary,
                **extra,
            ),
        )

    def _choose_model(
        self, command: AskCommand, month: date, trace: AskTrace
    ) -> ActionModel:
        """El modelo que pide la persona (Haiku sin elección); Haiku si pide Sonnet y el gasto
        del mes pasa del 70 %.

        La traza guarda lo pedido y, si cambia, por qué."""
        if not self._models:
            return self._model
        asked = command.model_choice or DEFAULT_MODEL_CHOICE
        spend = self._spend.find(month) if self._spend is not None else None
        chosen = model_for(asked, spend, self._budget)
        if chosen not in self._models:
            chosen = (
                DEFAULT_MODEL_CHOICE
                if DEFAULT_MODEL_CHOICE in self._models
                else next(iter(self._models))
            )
        trace.model_choice = asked
        if chosen != asked:
            trace.events.append(
                {
                    "guard": "budget",
                    "reason": "model_fallback",
                    "from": asked,
                    "to": chosen,
                }
            )
            logger.info(
                "Gasto del mes en el 70 %% del presupuesto: %s pasa a %s", asked, chosen
            )
        return self._models[chosen]

    def _call_model(
        self,
        trace: AskTrace,
        month: date,
        call: Callable[[], _Reply],
    ) -> _Reply:
        """Llama al modelo y suma su coste al gasto del mes, a las métricas y a la traza."""
        try:
            reply = call()
        except ModelBudgetExhausted as error:
            if self._spend is None:
                trace.outcome = "error"
                raise
            rate_limited = isinstance(error, ModelRateLimited)
            seconds = self._pause.start(self._clock.elapsed(), rate_limited)
            logger.warning(
                "Anthropic responde %s: la caja se pausa %d s",
                "429 sin retry-after" if rate_limited else "sin crédito o límite de gasto",
                seconds,
            )
            trace.outcome = "budget"
            raise budget_exhausted() from error
        except ModelUnavailable:
            trace.outcome = "error"
            raise
        self._pause.answered()
        if self._spend is not None:
            self._spend.record(month, reply.cost)
        trace.input_tokens += reply.input_tokens
        trace.output_tokens += reply.output_tokens
        trace.cache_read_input_tokens += reply.cache_read_input_tokens
        trace.cache_creation_input_tokens += reply.cache_creation_input_tokens
        trace.cost += reply.cost
        self._metrics.tokens_and_cost(
            reply.input_tokens,
            reply.output_tokens,
            reply.cost,
            cache_read_tokens=reply.cache_read_input_tokens,
            cache_write_tokens=reply.cache_creation_input_tokens,
        )
        return reply

    @staticmethod
    def _translate_language(calls: list[dict[str, Any]]) -> str | None:
        for call in calls:
            if call.get("name") == "translate":
                return str(call.get("input", {}).get("language", "")) or None
        return None

    def _translate(
        self,
        translator: DocumentTranslator,
        masked: AskCommand,
        language: str,
        trace: AskTrace,
        month: date,
    ) -> dict[str, Any]:
        # Se traduce el documento entero, aunque el modelo haya visto solo algunas páginas,
        # con cada encabezado como «[Página N]», sin «(actual)» (#127).
        whole = translation_source(masked.translation_text)
        text = whole[:MAX_TRANSLATION_CHARS]
        reply = self._call_model(
            trace, month, lambda: translator.translate(text, language)
        )
        return {
            "language": language,
            "text": reply.text,
            "partial": len(whole) > MAX_TRANSLATION_CHARS,
            "model": reply.model or None,
        }

    def _is_off_topic(self, masked: AskCommand, call: dict[str, Any]) -> bool:
        inputs = call.get("input", {})
        text = str(inputs.get("text", ""))
        if is_blocked_message(text):
            return True
        # Las citas cuentan como texto de la respuesta: una respuesta en otro idioma que
        # el documento comparte con él lo que cita. Una cita que no está la cambia después
        # el chequeo de citas por «No lo encuentro en el documento».
        quotes = [
            str(item.get("quote", ""))
            for item in inputs.get("evidence") or []
            if isinstance(item, dict)
        ]
        return (
            self._guards.check_answer(
                masked.request, " ".join([text, *quotes]), masked.document_text
            )
            is not None
        )

    def _check_quotes(
        self, masked: AskCommand, calls: list[dict[str, Any]], trace: AskTrace
    ) -> list[dict[str, Any]]:
        """Guardrail 3 con citas: cambia por «No lo encuentro en el documento» cada `answer`
        cuya cita no está en el documento o que responde sin cita a una pregunta sobre el
        contenido. Una respuesta fija sale sin citas; las demás llamadas no cambian."""
        checked: list[dict[str, Any]] = []
        for index, call in enumerate(calls):
            if call.get("name") != "answer":
                checked.append(call)
                continue
            inputs = call.get("input", {})
            others = {key: value for key, value in inputs.items() if key != "evidence"}
            if is_fixed_answer(str(inputs.get("text", ""))):
                checked.append({**call, "input": others})
                continue
            reason, evidence = self._guards.check_quotes(
                masked.request, inputs.get("evidence"), masked.document_text
            )
            if reason is None:
                kept = {**others, **({"evidence": evidence} if evidence else {})}
                checked.append({**call, "input": kept})
                continue
            trace.events.append(
                {"guard": "output", "reason": reason, "index": index, "name": "answer"}
            )
            self._metrics.guard_event("output", reason)
            checked.append(not_found_answer(masked.document_text))
        return checked

    def _record_trace(self, trace: AskTrace) -> str | None:
        try:
            return self._tracer.record(trace)
        except Exception:  # noqa: BLE001 - un fallo del trazador no cambia la respuesta
            logger.warning("No se pudo registrar la traza", exc_info=False)
            return None

    def metered(
        self, client_id: str, ip: str, trace: AskTrace, call: Callable[[], _Reply]
    ) -> _Reply:
        """Una llamada al modelo fuera de la caja (el mapa de huecos y las respuestas, #224) con
        los mismos frenos que una petición: límites del día, presupuesto del mes y pausa. Cuenta
        como una acción; sin acciones que queden, no llama al modelo."""
        day = self._clock.today()
        month = month_of(day)
        if self._spend is not None and (
            self.is_paused() or is_budget_exhausted(self._spend.find(month), self._budget)
        ):
            trace.outcome = "budget"
            raise budget_exhausted()
        with self._usage_lock:
            usage = self._usage.find(day, client_id, ip)
            if usage.app >= self._limits.app:
                trace.outcome = "limited"
                raise limit_reached()
            if is_limit_reached(usage, self._limits):
                trace.outcome = "limited"
                raise actions_limit_reached()
            self._usage.record(day, client_id, ip)
        trace.route = "llm"
        return self._call_model(trace, month, call)

    def finish(self, trace: AskTrace, started: float) -> str | None:
        """Cierra la traza de una llamada de `metered`: métricas, latencia y registro."""
        trace.latency_seconds = self._clock.elapsed() - started
        self._metrics.count(trace.outcome)
        self._metrics.latency(trace.latency_seconds)
        return self._record_trace(trace)

    def mask(self, text: str) -> tuple[str, dict[str, str]]:
        return self._guards.mask(text)

    def now(self) -> float:
        return self._clock.elapsed()
