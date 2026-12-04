from __future__ import annotations

import base64
import hashlib
import hmac
import ipaddress
import json
import re
import secrets
import time
from collections import defaultdict, deque
from urllib.parse import urlsplit

import jwt
from fastapi import Cookie, Header, HTTPException, Request, status

from app.config import settings

OPERATOR_COOKIE_NAME = "fg_operator_session"
DEVICE_COOKIE_NAME = "fg_device_token"
NOTIFY_COOKIE_NAME = "fg_notify_session"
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


ALLOWED_OPERATOR_ROLES = {"civic_operator", "emergency_operator"}


def verify_operator_token(token: str, workspace: str = "civic") -> str | None:
    if not token:
        return None
    if workspace == "emergency":
        if is_development_env():
            expected = settings.emergency_passcode.strip() or settings.operator_passcode.strip()
        else:
            expected = settings.emergency_passcode.strip()
        if expected and hmac.compare_digest(token.encode("utf-8"), expected.encode("utf-8")):
            return "emergency_operator"
        return None
    expected = settings.operator_passcode.strip()
    if expected and hmac.compare_digest(token.encode("utf-8"), expected.encode("utf-8")):
        return "civic_operator"
    return None


def create_operator_session_token(role: str = "civic_operator") -> tuple[str, int]:
    """Mint an HMAC-SHA256 signed HttpOnly session token."""
    secret = _effective_session_secret()
    if not secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Operator session secret is not configured for production.",
        )
    norm_role = role if role in ALLOWED_OPERATOR_ROLES else "civic_operator"
    now_s = int(time.time())
    exp_s = now_s + max(300, settings.operator_session_ttl_seconds)
    payload = {
        "sub": norm_role,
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
        if payload.get("sub") not in ALLOWED_OPERATOR_ROLES:
            return None
        return payload
    except Exception:
        return None


def _effective_signing_key() -> str:
    return (
        settings.operator_session_secret.strip()
        or settings.operator_passcode.strip()
        or _DEV_EPHEMERAL_SESSION_SECRET
    )


def create_report_tracking_token(report_id: str) -> str:
    """Mint an HMAC-SHA256 receipt token binding caller ownership to a specific report ID."""
    key = _effective_signing_key()
    sig = hmac.new(key.encode("utf-8"), f"track:{report_id}".encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{report_id}.{sig}"


def verify_report_tracking_token(token: str) -> str | None:
    """Verify server-signed report tracking receipt and return report_id if authentic."""
    if not token or "." not in token:
        return None
    report_id, sig = token.strip().split(".", 1)
    if not report_id or not sig:
        return None
    key = _effective_signing_key()
    expected = hmac.new(key.encode("utf-8"), f"track:{report_id}".encode("utf-8"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    return report_id


def mint_device_cookie_token() -> tuple[str, str]:
    """Return (signed_cookie_value, irreversible_device_hash) for anonymous anti-abuse checks."""
    device_id = secrets.token_hex(16)
    key = _effective_signing_key()
    sig = hmac.new(key.encode("utf-8"), f"dev:{device_id}".encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{device_id}.{sig}", hash_device_id(device_id)


def hash_device_id(device_id: str) -> str:
    key = _effective_signing_key()
    return hmac.new(key.encode("utf-8"), f"hash:{device_id}".encode("utf-8"), hashlib.sha256).hexdigest()


def verify_device_cookie_token(cookie_value: str | None) -> str | None:
    """Verify signed anonymous device token cookie and return its irreversible voter/creator hash."""
    if not cookie_value or "." not in cookie_value:
        return None
    device_id, sig = cookie_value.strip().split(".", 1)
    if not device_id or not sig:
        return None
    key = _effective_signing_key()
    expected = hmac.new(key.encode("utf-8"), f"dev:{device_id}".encode("utf-8"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    return hash_device_id(device_id)


NOTIFY_TOKEN_TTL_SECONDS = 86400 * 30  # 30 days


def hash_notify_client_id(client_id: str) -> str:
    """Separate domain-separated HMAC hash for notification client ownership (never reused from fg_device_token)."""
    key = _effective_signing_key()
    return hmac.new(key.encode("utf-8"), f"notify-hash:{client_id}".encode("utf-8"), hashlib.sha256).hexdigest()


def mint_notify_client_token(
    client_id: str | None = None,
    *,
    ttl_seconds: int = NOTIFY_TOKEN_TTL_SECONDS,
) -> tuple[str, str]:
    """Mint (signed_notify_token, irreversible_client_hash) with embedded expiry, isolated from fg_device_token."""
    cid = client_id or secrets.token_hex(16)
    exp_s = int(time.time()) + max(60, int(ttl_seconds))
    key = _effective_signing_key()
    sig = hmac.new(key.encode("utf-8"), f"notify-client:{cid}:{exp_s}".encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{cid}.{exp_s}.{sig}", hash_notify_client_id(cid)


def parse_and_verify_notify_client_token(
    token_value: str | None,
    *,
    now_epoch_s: int | None = None,
) -> tuple[str, str] | None:
    """Verify signed notification client credential + expiry; return (client_id, client_hash) or None."""
    if not token_value:
        return None
    parts = token_value.strip().split(".")
    if len(parts) != 3:
        return None
    client_id, exp_str, sig = parts
    if not client_id or not exp_str or not sig:
        return None
    try:
        exp_s = int(exp_str)
    except ValueError:
        return None
    now_s = int(time.time()) if now_epoch_s is None else int(now_epoch_s)
    if exp_s < now_s:
        return None
    key = _effective_signing_key()
    expected = hmac.new(key.encode("utf-8"), f"notify-client:{client_id}:{exp_s}".encode("utf-8"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    return client_id, hash_notify_client_id(client_id)


def verify_notify_client_token(token_value: str | None) -> str | None:
    """Verify signed notification client credential and return its irreversible client hash."""
    parsed = parse_and_verify_notify_client_token(token_value)
    return parsed[1] if parsed else None


def renew_notify_client_token(
    token_value: str | None,
    *,
    ttl_seconds: int = NOTIFY_TOKEN_TTL_SECONDS,
) -> tuple[str, str] | None:
    """Renew a valid, non-expired notification token while preserving the same client_id and ownership hash."""
    parsed = parse_and_verify_notify_client_token(token_value)
    if not parsed:
        return None
    client_id, _ = parsed
    return mint_notify_client_token(client_id=client_id, ttl_seconds=ttl_seconds)


def normalize_cors_origins(raw_origins: str) -> list[str]:
    """
    Normalize configured CORS / CSRF origins:
      - Trim whitespace and redundant trailing slashes
      - Reject wildcard `*` origins when credentialed cookies are enabled
      - Preserve valid http/https scheme + host[:port] origins uniquely
    """
    normalized: list[str] = []
    seen: set[str] = set()
    for part in (raw_origins or "").split(","):
        cleaned = part.strip().rstrip("/")
        if not cleaned or "*" in cleaned:
            continue
        parsed = urlsplit(cleaned)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            continue
        canonical = f"{parsed.scheme}://{parsed.netloc}".lower()
        if canonical not in seen:
            seen.add(canonical)
            normalized.append(canonical)
    return normalized


def _allowed_origin_set() -> set[str]:
    return set(normalize_cors_origins(settings.cors_allowed_origins))


VERCEL_PREVIEW_ORIGIN_RE = re.compile(r"^https://flood-guard-mumbai(?:-[a-z0-9-]+)?\.vercel\.app$")


def _is_trusted_origin(origin: str) -> bool:
    if not origin:
        return False
    if origin in _allowed_origin_set() or origin == "https://flood-guard-mumbai.vercel.app":
        return True
    return bool(VERCEL_PREVIEW_ORIGIN_RE.match(origin))


def _check_csrf_origin_for_cookie_mutation(request: Request) -> None:
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    origin = (request.headers.get("origin") or "").strip().rstrip("/").lower()
    referer = (request.headers.get("referer") or "").strip().lower()

    if origin:
        if not _is_trusted_origin(origin):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cross-origin cookie mutation blocked (untrusted Origin).",
            )
        return

    if referer:
        parsed_ref = urlsplit(referer)
        ref_origin = f"{parsed_ref.scheme}://{parsed_ref.netloc}".lower() if parsed_ref.scheme and parsed_ref.netloc else ""
        if not _is_trusted_origin(ref_origin):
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
        role = verify_operator_token(token, "civic") or verify_operator_token(token, "emergency")
        if role:
            return role
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid operator passcode.",
        )

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Operator authentication required. Sign in via /api/auth/operator-login or provide token.",
    )


def require_civic_operator(
    request: Request,
    authorization: str | None = Header(default=None),
    x_operator_token: str | None = Header(default=None, alias="X-Operator-Token"),
    fg_operator_session: str | None = Cookie(default=None, alias=OPERATOR_COOKIE_NAME),
) -> str:
    role = require_operator(request, authorization, x_operator_token, fg_operator_session)
    if role != "civic_operator":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Civic Operations role required.")
    return role


def require_emergency_operator(
    request: Request,
    authorization: str | None = Header(default=None),
    x_operator_token: str | None = Header(default=None, alias="X-Operator-Token"),
    fg_operator_session: str | None = Cookie(default=None, alias=OPERATOR_COOKIE_NAME),
) -> str:
    role = require_operator(request, authorization, x_operator_token, fg_operator_session)
    if role != "emergency_operator":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Emergency Operations role required.")
    return role


_JWKS_CLIENT_CACHE: dict[str, jwt.PyJWKClient] = {}


def _get_jwks_client(supabase_url: str) -> jwt.PyJWKClient:
    base = supabase_url.rstrip("/")
    if base not in _JWKS_CLIENT_CACHE:
        _JWKS_CLIENT_CACHE[base] = jwt.PyJWKClient(f"{base}/auth/v1/.well-known/jwks.json", cache_keys=True)
    return _JWKS_CLIENT_CACHE[base]


def verify_supabase_citizen_token(token: str | None) -> str | None:
    """
    Cryptographically verify a Supabase-issued Citizen access token (JWT).
    Prefers JWKS for asymmetric algorithms (RS256/ES256/EdDSA); falls back to
    SUPABASE_JWT_SECRET for HS256. Validates signature, exp, aud='authenticated', iss, and sub.
    """
    if not token:
        return None
    cleaned = token.strip()
    if not cleaned:
        return None
    try:
        header = jwt.get_unverified_header(cleaned)
        alg = str(header.get("alg") or "")
        supa_url = settings.supabase_url.strip().rstrip("/")
        issuer = f"{supa_url}/auth/v1" if supa_url else None

        if alg in ("RS256", "ES256", "EdDSA") and supa_url:
            signing_key = _get_jwks_client(supa_url).get_signing_key_from_jwt(cleaned).key
            algs = [alg]
        elif alg == "HS256" and settings.supabase_jwt_secret.strip():
            signing_key = settings.supabase_jwt_secret.strip()
            algs = ["HS256"]
        else:
            return None

        decode_kwargs: dict[str, object] = {
            "algorithms": algs,
            "audience": "authenticated",
            "options": {"require": ["exp", "sub"]},
        }
        if issuer:
            decode_kwargs["issuer"] = issuer

        payload = jwt.decode(cleaned, signing_key, **decode_kwargs)
        sub = str(payload.get("sub") or "").strip()
        return sub or None
    except Exception:
        return None


def require_citizen_user(
    authorization: str | None = Header(default=None),
) -> str:
    """Require a valid Supabase Citizen Bearer JWT. Operator cookies cannot substitute."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Citizen authentication required (Bearer token).",
        )
    token = authorization[7:].strip()
    sub = verify_supabase_citizen_token(token)
    if not sub:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired citizen session token.",
        )
    return sub


def require_citizen_or_operator(
    request: Request,
    authorization: str | None = Header(default=None),
    x_operator_token: str | None = Header(default=None, alias="X-Operator-Token"),
    fg_operator_session: str | None = Cookie(default=None, alias=OPERATOR_COOKIE_NAME),
) -> str:
    """Allow either a verified Supabase Citizen JWT or an authenticated Operator session."""
    if authorization and authorization.lower().startswith("bearer "):
        sub = verify_supabase_citizen_token(authorization[7:].strip())
        if sub:
            return f"citizen:{sub}"
    return require_operator(request, authorization, x_operator_token, fg_operator_session)


def _is_trusted_proxy_ip(ip_str: str, trusted_entries: set[str]) -> bool:
    if not ip_str or ip_str == "unknown":
        return False
    if ip_str in trusted_entries:
        return True
    try:
        ip_obj = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    for entry in trusted_entries:
        if "/" not in entry:
            continue
        try:
            if ip_obj in ipaddress.ip_network(entry, strict=False):
                return True
        except ValueError:
            continue
    return False


def resolve_client_ip(request: Request) -> str:
    """
    Resolve client IP safely: trust X-Forwarded-For ONLY when the direct peer
    (request.client.host) matches an exact IP or CIDR in settings.trusted_proxies.
    """
    peer_ip = request.client.host if request.client else "unknown"
    trusted = {p.strip() for p in settings.trusted_proxies.split(",") if p.strip()}
    if _is_trusted_proxy_ip(peer_ip, trusted):
        xff = request.headers.get("x-forwarded-for", "")
        if xff:
            parts = [p.strip() for p in xff.split(",") if p.strip()]
            # Pick right-most non-trusted proxy hop
            for ip in reversed(parts):
                if not _is_trusted_proxy_ip(ip, trusted):
                    return ip
            if parts:
                return parts[0]
    return peer_ip


class SlidingWindowRateLimiter:
    """
    In-memory per-IP sliding window rate limiter (60s window).
    Requires single-worker deployment (EXPECTED_WORKERS=1) unless backed by Redis.
    """

    def __init__(
        self,
        max_requests_per_min: int,
        *,
        detail: str = "Rate limit exceeded. Please wait before trying again.",
    ) -> None:
        self.max_requests = max(1, max_requests_per_min)
        self.detail = detail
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
                detail=self.detail,
            )
        q.append(now)


report_rate_limiter = SlidingWindowRateLimiter(
    settings.report_rate_limit_per_min,
    detail="Rate limit exceeded for hazard reports. Please wait before submitting again.",
)
auth_rate_limiter = SlidingWindowRateLimiter(
    settings.auth_rate_limit_per_min,
    detail="Too many authentication attempts. Wait 60 seconds before trying again.",
)
automation_rate_limiter = SlidingWindowRateLimiter(
    settings.n8n_rate_limit_per_min,
    detail="Automation service rate limit exceeded. Wait before polling again.",
)
notify_rate_limiter = SlidingWindowRateLimiter(
    settings.notify_rate_limit_per_min,
    detail="Too many notification/device registration requests. Wait 60 seconds before retrying.",
)


def rate_limit_reports(request: Request) -> None:
    report_rate_limiter.check(resolve_client_ip(request))


def rate_limit_auth(request: Request) -> None:
    auth_rate_limiter.check(resolve_client_ip(request))


def rate_limit_automation(request: Request) -> None:
    automation_rate_limiter.check(f"auto:{resolve_client_ip(request)}")


def rate_limit_notifications(request: Request) -> None:
    notify_rate_limiter.check(f"notify:{resolve_client_ip(request)}")


def optional_notify_client(
    request: Request,
    x_notify_client_token: str | None = Header(default=None, alias="X-Notify-Client-Token"),
    fg_notify_session: str | None = Cookie(default=None, alias=NOTIFY_COOKIE_NAME),
) -> str | None:
    """Resolve verified citizen notification client hash if present (header preferred for mobile, cookie for web)."""
    if x_notify_client_token:
        return verify_notify_client_token(x_notify_client_token)
    if fg_notify_session:
        client_hash = verify_notify_client_token(fg_notify_session)
        if client_hash:
            _check_csrf_origin_for_cookie_mutation(request)
            return client_hash
    return None


def resolve_notify_client(
    request: Request,
    x_notify_client_token: str | None = Header(default=None, alias="X-Notify-Client-Token"),
    fg_notify_session: str | None = Cookie(default=None, alias=NOTIFY_COOKIE_NAME),
) -> str:
    """Require valid signed notification client credential (cookie or X-Notify-Client-Token)."""
    if x_notify_client_token:
        client_hash = verify_notify_client_token(x_notify_client_token)
        if client_hash:
            return client_hash
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid notification client token.",
        )
    if fg_notify_session:
        client_hash = verify_notify_client_token(fg_notify_session)
        if client_hash:
            _check_csrf_origin_for_cookie_mutation(request)
            return client_hash
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Notification client session required. Register via /api/notifications/session first.",
    )


def require_automation_service(
    request: Request,
    authorization: str | None = Header(default=None),
    x_automation_token: str | None = Header(default=None, alias="X-Automation-Token"),
) -> str:
    """
    Dedicated service-to-service authentication for external n8n workflows.
    Never reuses the human OPERATOR_PASSCODE and fails closed when N8N_SERVICE_TOKEN is unset.
    """
    expected = settings.n8n_service_token.strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Automation service token (N8N_SERVICE_TOKEN) is not configured.",
        )
    rate_limit_automation(request)
    token = _extract_token(authorization, x_automation_token)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Automation service token required (X-Automation-Token or Bearer).",
        )
    if not hmac.compare_digest(token.encode("utf-8"), expected.encode("utf-8")):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid automation service token.",
        )
    return "n8n_automation_service"


LOCAL_DEV_HTTP_HOSTS = {"localhost", "127.0.0.1", "testserver", "10.0.2.2", ""}


def cookie_security_params(request: Request) -> dict[str, object]:
    """
    Cross-site HTTPS (e.g. Vercel -> Render) requires SameSite=None; Secure=True.
    In local HTTP development (localhost, 127.0.0.1, testserver, Android emulator 10.0.2.2
    without HTTPS), fall back to SameSite=Lax; Secure=False so dev clients accept cookies over HTTP.
    Production environments and unknown hosts ALWAYS enforce Secure=True; SameSite=None.
    """
    fwd_proto = (request.headers.get("x-forwarded-proto") or "").strip().lower()
    is_https = request.url.scheme == "https" or fwd_proto == "https"
    host = (request.url.hostname or "").strip().lower()
    if is_development_env() and not is_https and host in LOCAL_DEV_HTTP_HOSTS:
        return {"samesite": "lax", "secure": False}
    return {"samesite": "none", "secure": True}
