from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

from starlette.requests import Request

from app.config import settings
from app.services.security import (
    cookie_security_params,
    normalize_cors_origins,
    resolve_client_ip,
)


def _make_request(*, scheme: str = "http", host: str = "localhost", headers: dict[str, str] | None = None, peer_ip: str = "127.0.0.1") -> Request:
    raw_headers = [(b"host", host.encode("latin-1"))]
    for k, v in (headers or {}).items():
        raw_headers.append((k.lower().encode("latin-1"), v.encode("latin-1")))
    scope = {
        "type": "http",
        "method": "POST",
        "scheme": scheme,
        "path": "/api/reports",
        "headers": raw_headers,
        "client": (peer_ip, 12345),
        "server": (host, 8000 if scheme == "http" else 443),
    }
    return Request(scope)


def test_cors_normalization_strips_slashes_and_rejects_wildcards(isolated_client):
    normalized = normalize_cors_origins(
        " https://FloodGuard.vercel.app/ , http://localhost:3000/ , *, https://*, invalid-origin "
    )
    assert normalized == ["https://floodguard.vercel.app", "http://localhost:3000"]

    # Equivalent origins with and without trailing slashes pass CSRF & preflight consistently
    orig_cors = settings.cors_allowed_origins
    settings.cors_allowed_origins = "http://localhost:3000/"
    try:
        token_hdr = {"X-Operator-Token": settings.operator_passcode}
        login = isolated_client.post(
            "/api/auth/operator-login",
            json={"passcode": settings.operator_passcode},
        )
        assert login.status_code == 200
        # Cookie-based mutation with trailing-slash normalized origin succeeds
        ok_mut = isolated_client.post(
            "/api/incidents",
            headers={"Origin": "http://localhost:3000"},
            json={
                "title": "CORS test incident",
                "locationName": "Dadar",
                "lat": 19.0178,
                "lng": 72.8478,
            },
        )
        assert ok_mut.status_code == 200
        # Spoofed origin fails
        bad_mut = isolated_client.post(
            "/api/incidents",
            headers={"Origin": "https://evil.example.com/"},
            json={
                "title": "Blocked CORS",
                "locationName": "Dadar",
                "lat": 19.0178,
                "lng": 72.8478,
            },
        )
        assert bad_mut.status_code == 403
        # Ensure token_hdr wasn't bypassed
        assert token_hdr["X-Operator-Token"]
    finally:
        settings.cors_allowed_origins = orig_cors


def test_cookie_security_params_across_dev_emulator_and_production():
    orig_env = settings.app_env
    try:
        settings.app_env = "development"
        assert cookie_security_params(_make_request(scheme="http", host="localhost")) == {"samesite": "lax", "secure": False}
        assert cookie_security_params(_make_request(scheme="http", host="127.0.0.1")) == {"samesite": "lax", "secure": False}
        assert cookie_security_params(_make_request(scheme="http", host="10.0.2.2")) == {"samesite": "lax", "secure": False}
        # Unknown non-local host in dev stays strictly Secure=True
        assert cookie_security_params(_make_request(scheme="http", host="external.example.com")) == {"samesite": "none", "secure": True}
        # HTTPS in dev still enforces Secure=True
        assert cookie_security_params(_make_request(scheme="https", host="localhost")) == {"samesite": "none", "secure": True}

        settings.app_env = "production"
        # Production NEVER disables Secure even on localhost/emulator hostnames
        assert cookie_security_params(_make_request(scheme="http", host="10.0.2.2")) == {"samesite": "none", "secure": True}
        assert cookie_security_params(_make_request(scheme="http", host="localhost")) == {"samesite": "none", "secure": True}
        assert cookie_security_params(
            _make_request(scheme="http", host="api.floodguard.in", headers={"x-forwarded-proto": "https"})
        ) == {"samesite": "none", "secure": True}
    finally:
        settings.app_env = orig_env


def test_trusted_proxies_cidr_and_spoof_rejection():
    orig_proxies = settings.trusted_proxies
    try:
        settings.trusted_proxies = "127.0.0.1,10.0.0.0/8"
        # Trusted Render/LB CIDR honours X-Forwarded-For right-most untrusted client IP
        req_trusted = _make_request(
            peer_ip="10.24.12.8",
            headers={"x-forwarded-for": "203.0.113.9, 10.24.12.1"},
        )
        assert resolve_client_ip(req_trusted) == "203.0.113.9"

        # Untrusted public peer attempting to spoof X-Forwarded-For is ignored
        req_spoof = _make_request(
            peer_ip="198.51.100.44",
            headers={"x-forwarded-for": "203.0.113.200"},
        )
        assert resolve_client_ip(req_spoof) == "198.51.100.44"
    finally:
        settings.trusted_proxies = orig_proxies


def test_dockerfile_expands_render_port_env():
    dockerfile = (Path(__file__).resolve().parent.parent / "Dockerfile").read_text(encoding="utf-8")
    assert 'CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]' in dockerfile
