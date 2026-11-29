from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from collections import defaultdict, deque

from fastapi import Cookie, Header, HTTPException, Request, status

from app.config import settings

OPERATOR_COOKIE_NAME = "fg_operator_session"
_DEV_EPHEMERAL_SESSION_SECRET = secrets.token_hex(32)


def is_development_env() -> bool:
    return settings.app_env.strip().lower() == "development"


def _effective_session_secret() -> str:
    configured = settings.operator_session_secret.strip()
    if configured:
        return configured
    if is_development_env():
        return _DEV_EPHEMERAL_SESSION_SECRET
    return ""


def is_operator_auth_configured() -> bool:
    if not settings.operator_passcode.strip():
        return False
    return bool(_effective_session_secret())


def verify_operator_token(token: str) -> bool:
    expected = settings.operator_passcode.strip()
    if not expected or not token:
        return False
    return hmac.compare_digest(token.encode("utf-8"), expected.encode("utf-8"))


def create_operator_session_token() -> tuple[str, int]:
    """Mint an HMAC-SHA256 signed HttpOnly session token."""
    secret = _effective_session_secret()
    if not secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Operator session secret is not configured for production.",
        )
    now_s = int(time.time())
    exp_s = now_s + max(300, settings.operator_session_ttl_seconds)
    payload = {
        "sub": "civic_operator",
        "iat": now_s,
        "exp": exp_s,
        "nonce": secrets.token_hex(8),
    }
    raw = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8")).decode("ascii")
    sig = hmac.new(secret.encode("utf-8"), raw.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{raw}.{sig}", exp_s


def verify_operator_session_token(cookie_value: str | None) -> dict | None:
    if not cookie_value or "." not in cookie_value:
        return None
    secret = _effective_session_secret()
    if not secret:
        return None
    try:
        raw, sig = cookie_value.split(".", 1)
        expected_sig = hmac.new(secret.encode("utf-8"), raw.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected_sig):
            return None
        payload = json.loads(base64.urlsafe_b64decode(raw.encode("ascii")).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        if payload.get("sub") != "civic_operator":
            return None
        return payload
    except Exception:
        return None


def _allowed_origin_set() -> set[str]:
    return {o.strip().rstrip("/") for o in settings.cors_allowed_origins.split(",") if o.strip()}


def _check_csrf_origin_for_cookie_mutation(request: Request) -> None:
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    origin = (request.headers.get("origin") or "").strip().rstrip("/")
    referer = (request.headers.get("referer") or "").strip()
    allowed = _allowed_origin_set()

    if origin:
        if origin not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cross-origin cookie mutation blocked (untrusted Origin).",
            )
        return

    if referer:
        if not any(referer.startswith(o) for o in allowed):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cross-origin cookie mutation blocked (untrusted Referer).",
            )
        return

    # If browser didn't send Origin/Referer (e.g. non-CORS form or test), require custom CSRF header
    if request.headers.get("x-csrf-protection") != "1":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing Origin or X-CSRF-Protection header for cookie-authenticated mutation.",
        )


def _extract_token(authorization: str | None, x_operator_token: str | None) -> str:
    if x_operator_token:
        return x_operator_token.strip()
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return ""


def require_operator(
    request: Request,
    authorization: str | None = Header(default=None),
    x_operator_token: str | None = Header(default=None, alias="X-Operator-Token"),
    fg_operator_session: str | None = Cookie(default=None, alias=OPERATOR_COOKIE_NAME),
) -> str:
    if not is_operator_auth_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Operator authentication is not configured safely on the server.",
        )

    # 1. Server-issued HttpOnly session cookie (with CSRF origin validation on mutations)
    if fg_operator_session:
        session = verify_operator_session_token(fg_operator_session)
        if session is not None:
            _check_csrf_origin_for_cookie_mutation(request)
            return str(session["sub"])

    # 2. Explicit API header token (CLI/service tests)
    token = _extract_token(authorization, x_operator_token)
    if token:
        if verify_operator_token(token):
            return "civic_operator"
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid operator passcode.",
        )

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Operator authentication required. Sign in via /api/auth/operator-login or provide token.",
    )


def resolve_client_ip(request: Request) -> str:
    """
    Resolve client IP safely: trust X-Forwarded-For ONLY when the direct peer
    (request.client.host) is in settings.trusted_proxies.
    """
    peer_ip = request.client.host if request.client else "unknown"
    trusted = {p.strip() for p in settings.trusted_proxies.split(",") if p.strip()}
    if peer_ip in trusted:
        xff = request.headers.get("x-forwarded-for", "")
        if xff:
            parts = [p.strip() for p in xff.split(",") if p.strip()]
            # Pick right-most non-trusted proxy hop
            for ip in reversed(parts):
                if ip not in trusted:
                    return ip
            if parts:
                return parts[0]
    return peer_ip


class SlidingWindowRateLimiter:
    """
    In-memory per-IP sliding window rate limiter (60s window).
    Requires single-worker deployment (EXPECTED_WORKERS=1) unless backed by Redis.
    """

    def __init__(self, max_requests_per_min: int) -> None:
        self.max_requests = max(1, max_requests_per_min)
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def reset(self) -> None:
        self._hits.clear()

    def check(self, client_key: str) -> None:
        now = time.monotonic()
        cutoff = now - 60.0
        q = self._hits[client_key]
        while q and q[0] < cutoff:
            q.popleft()
        if len(q) >= self.max_requests:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Rate limit exceeded for hazard reports. Please wait before submitting again.",
            )
        q.append(now)


report_rate_limiter = SlidingWindowRateLimiter(settings.report_rate_limit_per_min)


def rate_limit_reports(request: Request) -> None:
    report_rate_limiter.check(resolve_client_ip(request))
