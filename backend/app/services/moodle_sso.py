"""Short-lived, one-use signed handoffs into the local Moodle browser session."""
import base64
import hashlib
import hmac
import json
import secrets
import time
from urllib.parse import quote, unquote, urlsplit

from app.core.config import settings

_TICKET_LIFETIME_SECONDS = 60
_ISSUER = "smartclass"
_AUDIENCE = "smartclass-moodle"


class MoodleSsoNotConfigured(Exception):
    """The backend and local Moodle plugin do not share an SSO signing key."""


class InvalidMoodleTarget(Exception):
    """The requested destination is not a page on the configured Moodle site."""


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _key() -> bytes:
    secret = settings.MOODLE_SSO_SECRET
    if len(secret.encode("utf-8")) < 32:
        raise MoodleSsoNotConfigured
    return secret.encode("utf-8")


def _origin(parts):
    scheme = parts.scheme.lower()
    host = (parts.hostname or "").lower()
    if not host or scheme not in {"http", "https"} or parts.username or parts.password:
        raise InvalidMoodleTarget
    try:
        port = parts.port or (443 if scheme == "https" else 80)
    except ValueError as exc:
        raise InvalidMoodleTarget from exc
    return scheme, host, port


def _target_path(target_url: str, base_url: str) -> str:
    try:
        target = urlsplit(target_url)
        base = urlsplit(base_url)
        if _origin(target) != _origin(base):
            raise InvalidMoodleTarget
        path = target.path or "/"
        base_path = base.path.rstrip("/")
        if base_path:
            if path != base_path and not path.startswith(f"{base_path}/"):
                raise InvalidMoodleTarget
            path = path[len(base_path):] or "/"
        decoded_path = unquote(path)
        if (not path.startswith("/") or path.startswith("//") or "\\" in decoded_path
                or decoded_path.startswith("//")):
            raise InvalidMoodleTarget
        if any(segment in {".", ".."} for segment in decoded_path.split("/")):
            raise InvalidMoodleTarget
        if any(ord(char) < 32 or ord(char) == 127 for char in target_url):
            raise InvalidMoodleTarget
        return path + (f"?{target.query}" if target.query else "") + (f"#{target.fragment}" if target.fragment else "")
    except (TypeError, ValueError) as exc:
        raise InvalidMoodleTarget from exc


def _signed_ticket(moodle_user_id: int, target_path: str, now: int | None = None) -> str:
    key = _key()
    issued_at = int(time.time()) if now is None else now
    header = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    payload = _b64url(json.dumps({
        "iss": _ISSUER,
        "aud": _AUDIENCE,
        "sub": moodle_user_id,
        "to": target_path,
        "iat": issued_at,
        "exp": issued_at + _TICKET_LIFETIME_SECONDS,
        "jti": secrets.token_urlsafe(24),
    }, separators=(",", ":")).encode())
    body = f"{header}.{payload}"
    signature = _b64url(hmac.new(key, body.encode("ascii"), hashlib.sha256).digest())
    return f"{body}.{signature}"


def create_handoff_url(moodle_user_id: int, target_url: str) -> str:
    """Create the Moodle plugin URL; its nonce table prevents replay of the signed ticket."""
    base_url = (settings.MOODLE_PUBLIC_URL or settings.MOODLE_URL).rstrip("/")
    target_path = _target_path(target_url, base_url)
    ticket = _signed_ticket(moodle_user_id, target_path)
    return f"{base_url}/local/smartclass_sso/login.php?ticket={quote(ticket, safe='')}"
