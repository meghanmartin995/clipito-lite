"""Adaptadores del puerto `CodeChannel`: el código por SMS (Lleida.net, LabsMobile o Twilio) o por correo (Resend).

El texto es fijo y se escribe aquí; de fuera solo llegan el destino, el código y el nombre del documento,
que se limpia de enlaces y direcciones. Nada de un mensaje va al log: ni números, ni correos, ni códigos.

Configuración (variables de entorno):
- Correo: `RESEND_API_KEY`; `MAIL_FROM` (por defecto «Clipito <firmas@clipito.app>»); `RESEND_API_BASE` (tests).
- SMS: `SMS_PROVIDER` (lleida, labsmobile o twilio) y `SMS_KEY` («usuario:token» en LabsMobile, «ACxxx:authToken»
  en Twilio). Sin `SMS_PROVIDER` pero con `LLEIDA_USER` y `LLEIDA_KEY_SMS` (o `LLEIDA_API_KEY`), Lleida.net.
  `SMS_FROM` (remitente; en Lleida.net solo si está dado de alta allí, también `LLEIDA_SMS_SENDER`); `SMS_API_BASE` (tests).
Sin claves, el canal no existe: la web no lo ofrece.
"""

from __future__ import annotations

import base64
import html
import re
from collections.abc import Callable, Mapping
from typing import Any

import httpx

from api.sign_requests.code_application import CodeChannel, CodeUnsent

TIMEOUT_SECONDS = 15.0
DEFAULT_MAIL_FROM = "Clipito <firmas@clipito.app>"

_GSM = set(
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿"
    "abcdefghijklmnopqrstuvwxyzäöñüà"
)
_GSM_EXT = set("^{}\\[~]|€")

_SMS_TEXT = {
    "es": lambda t, c: f"Tu código de Clipito para «{t}»: {c}" if t else f"Tu código de Clipito: {c}",
    "en": lambda t, c: f"Your Clipito code for “{t}”: {c}" if t else f"Your Clipito code: {c}",
}
_MAIL = {
    "es": {
        "subject": "Tu código para firmar: {code}",
        "with_title": "Tu código para firmar «{title}» es {code}.",
        "plain": "Tu código para firmar es {code}.",
        "note": "Caduca en 10 minutos. Si no esperabas este correo, no hagas nada.",
    },
    "en": {
        "subject": "Your signing code: {code}",
        "with_title": "Your code to sign “{title}” is {code}.",
        "plain": "Your signing code is {code}.",
        "note": "It expires in 10 minutes. If you weren't expecting this email, ignore it.",
    },
}
_TLD = (
    "com|es|app|net|org|io|me|ly|co|info|biz|eu|cat|link|xyz|site|online|shop|top|click|ru|cn|tk|ml|ga|cf|gq|pw|cc|"
    "tv|us|uk|de|fr|it|pt|ai|gl|to|sh|page|dev|live|store|club|win|vip|icu|cyou|lat|bit"
)


def _lang(lang: str) -> str:
    return "en" if str(lang or "").lower().startswith("en") else "es"


def is_gsm(text: str) -> bool:
    return all(c in _GSM or c in _GSM_EXT for c in text)


def _fits(text: str) -> bool:
    """Cabe en un SMS: 160 en GSM-7 (las de la extensión cuentan dos) o 70 en UCS-2."""
    if is_gsm(text):
        return sum(2 if c in _GSM_EXT else 1 for c in text) <= 160
    return len(text) <= 70


def clean_title(title: str) -> str:
    """El nombre del documento tal como puede ir en un mensaje: sin enlaces, correos ni dominios, sin comillas, una línea."""
    text = re.sub(r"\.pdf$", "", str(title or ""), flags=re.IGNORECASE)
    text = re.sub(r"[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]", " ", text)
    text = re.sub(r"(?:https?://|www\.)\S*", " ", text, flags=re.IGNORECASE)
    text = re.sub(r"\S*@\S*", " ", text)
    text = re.sub(rf"[\w-]+(?:\.[\w-]+)*\.(?:{_TLD})\b(?:/\S*)?", " ", text, flags=re.IGNORECASE)
    text = re.sub(r"[«»“”„\"<>]", "", text)
    return re.sub(r"\s+", " ", text).strip()


def sms_text(code: str, title: str = "", lang: str = "es") -> str:
    """«Tu código de Clipito para «Contrato»: 123456» en un solo SMS; el título se acorta para caber."""
    make = _SMS_TEXT[_lang(lang)]
    clean = clean_title(title)
    if clean and _fits(make(clean, code)):
        return make(clean, code)
    dots = "..." if is_gsm(make("", code)) and is_gsm(clean) else "…"
    for n in range(len(clean) - 1, 2, -1):
        cut = clean[:n].rstrip() + dots
        if _fits(make(cut, code)):
            return make(cut, code)
    return make("", code)


def mail_message(code: str, title: str = "", lang: str = "es") -> dict[str, str]:
    words = _MAIL[_lang(lang)]
    clean = clean_title(title)[:120]
    line = words["with_title"].format(title=clean, code=code) if clean else words["plain"].format(code=code)
    text = f"{line}\n\n{words['note']}\n"
    body = (
        '<div style="font-family:-apple-system,Segoe UI,Inter,Arial,sans-serif;color:#111;font-size:15px;line-height:1.5">'
        f"<p>{html.escape(line.replace(code, '').rstrip(' .'))}</p>"
        f'<p style="font-size:28px;letter-spacing:6px;font-weight:600;margin:16px 0">{code}</p>'
        f'<p style="color:#666;font-size:13px">{html.escape(words["note"])}</p></div>'
    )
    return {"subject": words["subject"].format(code=code), "text": text, "html": body}


def _basic(key: str) -> str:
    return "Basic " + base64.b64encode(key.encode("utf-8")).decode("ascii")


Post = Callable[..., httpx.Response]


class _Http:
    def __init__(self, post: Post | None) -> None:
        self._post = post or httpx.post

    def post(self, url: str, **kwargs: Any) -> httpx.Response:
        try:
            return self._post(url, timeout=TIMEOUT_SECONDS, **kwargs)
        except httpx.HTTPError as error:
            raise CodeUnsent("El proveedor no responde") from error


def _json(response: httpx.Response) -> dict[str, Any]:
    try:
        data = response.json()
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


class ResendMail(_Http):
    """Correo por la API de Resend."""

    def __init__(self, key: str, sender: str = DEFAULT_MAIL_FROM, base: str = "", post: Post | None = None) -> None:
        super().__init__(post)
        self._key = key
        self._from = sender or DEFAULT_MAIL_FROM
        self._base = (base or "https://api.resend.com").rstrip("/")

    def send(self, destination: str, code: str, title: str, lang: str) -> None:
        message = mail_message(code, title, lang)
        response = self.post(
            f"{self._base}/emails",
            headers={"Authorization": f"Bearer {self._key}", "Content-Type": "application/json"},
            json={"from": self._from, "to": [destination], **message},
        )
        if response.status_code >= 300:
            raise CodeUnsent(f"Resend respondió {response.status_code}")


class LleidaSms(_Http):
    """SMS por Lleida.net. El remitente solo va si está dado de alta allí."""

    def __init__(self, user: str, key: str, sender: str = "", base: str = "", post: Post | None = None) -> None:
        super().__init__(post)
        self._user = user
        self._key = key
        self._sender = sender[:11]
        self._base = (base or "https://api.lleida.net").rstrip("/")

    def send(self, destination: str, code: str, title: str, lang: str) -> None:
        text = sms_text(code, title, lang)
        sms: dict[str, Any] = {"user": self._user, "dst": {"num": destination}, "txt": text}
        if not is_gsm(text):
            sms["data_coding"] = "unicode"
        if self._sender:
            sms["src"] = self._sender
        response = self.post(
            f"{self._base}/sms/v2/",
            headers={"Authorization": f"x-api-key {self._key}", "Accept": "application/json"},
            json={"sms": sms},
        )
        if not (response.status_code < 300 and str(_json(response).get("code")) == "200"):
            raise CodeUnsent(f"Lleida.net respondió {response.status_code}")


class LabsMobileSms(_Http):
    def __init__(self, key: str, sender: str = "Clipito", base: str = "", post: Post | None = None) -> None:
        super().__init__(post)
        self._key = key
        self._sender = sender or "Clipito"
        self._base = (base or "https://api.labsmobile.com").rstrip("/")

    def send(self, destination: str, code: str, title: str, lang: str) -> None:
        text = sms_text(code, title, lang)
        body: dict[str, Any] = {"message": text, "tpoa": self._sender, "recipient": [{"msisdn": destination[1:]}]}
        if not is_gsm(text):
            body["ucs2"] = "1"
        response = self.post(f"{self._base}/json/send", headers={"Authorization": _basic(self._key)}, json=body)
        if not (response.status_code < 300 and str(_json(response).get("code")) == "0"):
            raise CodeUnsent(f"LabsMobile respondió {response.status_code}")


class TwilioSms(_Http):
    def __init__(self, key: str, sender: str = "Clipito", base: str = "", post: Post | None = None) -> None:
        super().__init__(post)
        self._key = key
        self._sid = key.split(":", 1)[0]
        self._sender = sender or "Clipito"
        self._base = (base or "https://api.twilio.com").rstrip("/")

    def send(self, destination: str, code: str, title: str, lang: str) -> None:
        form = {"To": destination, "Body": sms_text(code, title, lang)}
        if re.fullmatch(r"MG[0-9a-fA-F]{32}", self._sender):
            form["MessagingServiceSid"] = self._sender
        else:
            form["From"] = self._sender
        response = self.post(
            f"{self._base}/2010-04-01/Accounts/{self._sid}/Messages.json",
            headers={"Authorization": _basic(self._key)},
            data=form,
        )
        if not (response.status_code < 300 and _json(response).get("sid")):
            raise CodeUnsent(f"Twilio respondió {response.status_code}")


def _env(environ: Mapping[str, str], name: str) -> str:
    return (environ.get(name) or "").strip()


def sms_from_env(environ: Mapping[str, str], post: Post | None = None) -> CodeChannel | None:
    provider = _env(environ, "SMS_PROVIDER").lower()
    key = _env(environ, "SMS_KEY")
    base = _env(environ, "SMS_API_BASE")
    sender = _env(environ, "SMS_FROM")
    lleida_user = _env(environ, "LLEIDA_USER")
    lleida_key = _env(environ, "LLEIDA_KEY_SMS") or _env(environ, "LLEIDA_API_KEY")
    if not provider and lleida_user and lleida_key and not key:
        provider = "lleida"
    if provider == "lleida":
        if not key and lleida_user and lleida_key:
            key = f"{lleida_user}:{lleida_key}"
        user, _, secret = key.partition(":")
        if not (user and secret):
            return None
        return LleidaSms(user, secret, sender or _env(environ, "LLEIDA_SMS_SENDER"), base, post)
    if provider == "labsmobile" and ":" in key:
        return LabsMobileSms(key, sender, base, post)
    if provider == "twilio" and ":" in key:
        return TwilioSms(key, sender, base, post)
    return None


def mail_from_env(environ: Mapping[str, str], post: Post | None = None) -> CodeChannel | None:
    key = _env(environ, "RESEND_API_KEY")
    if not key:
        return None
    return ResendMail(key, _env(environ, "MAIL_FROM") or DEFAULT_MAIL_FROM, _env(environ, "RESEND_API_BASE"), post)


def channels_from_env(environ: Mapping[str, str], post: Post | None = None) -> dict[str, CodeChannel]:
    """Los canales con claves: `sms`, `email`, los dos o ninguno."""
    channels: dict[str, CodeChannel] = {}
    sms = sms_from_env(environ, post)
    if sms is not None:
        channels["sms"] = sms
    mail = mail_from_env(environ, post)
    if mail is not None:
        channels["email"] = mail
    return channels
