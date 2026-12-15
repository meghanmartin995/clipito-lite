"""Lectura de la hora (`genTime`) de un `TimeStampToken` RFC 3161."""

from __future__ import annotations

from datetime import datetime

from asn1crypto import cms, core, tsp

from api.timestamp.application import TimestampUnavailable


class TokenTime:
    def generation_time(self, token: bytes) -> datetime:
        try:
            content = cms.ContentInfo.load(token)["content"]["encap_content_info"]["content"]
            if not isinstance(content, core.ParsableOctetString):
                raise TimestampUnavailable("El sello no trae su contenido")
            return tsp.TSTInfo.load(content.contents)["gen_time"].native
        except TimestampUnavailable:
            raise
        except (ValueError, TypeError, KeyError) as error:
            raise TimestampUnavailable("El sello no es RFC 3161") from error
