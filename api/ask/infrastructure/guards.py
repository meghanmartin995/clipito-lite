"""Adaptador de los guardrails de `api/guards` al puerto `Guards`."""

from __future__ import annotations

from api.guards import output, pii, topic


class GuardsAdapter:
    def mask(self, text: str) -> tuple[str, dict[str, str]]:
        return pii.mask(text)

    def check(self, request: str) -> dict:
        return topic.check(request)

    def validate(
        self, tool_calls: list, page_count: int
    ) -> tuple[list[dict], list[dict]]:
        return output.validate(tool_calls, page_count)

    def check_answer(self, request: str, text: str, document: str) -> str | None:
        return output.check_answer(request, text, document)

    def check_quotes(
        self, request: str, evidence: list[dict] | None, document: str
    ) -> tuple[str | None, list[dict]]:
        return output.check_quotes(request, evidence, document)
