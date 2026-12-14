"""Adaptador de los guardrails de `api/guards` al puerto `Guards`."""

from __future__ import annotations

from api.guards import output, pii, topic


class GuardsAdapter:
    def mask(self, text: str) -> tuple[str, dict[str, str]]:
        return pii.mask(text)

    def unmask(self, text: str, mapping: dict[str, str]) -> str:
        return pii.unmask(text, mapping)

    def check(self, request: str) -> dict:
        return topic.check(request)

    def validate(
        self, tool_calls: list, page_count: int
    ) -> tuple[list[dict], list[dict]]:
        return output.validate(tool_calls, page_count)
