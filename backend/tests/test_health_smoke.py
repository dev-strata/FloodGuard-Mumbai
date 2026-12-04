from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app


def test_asgi_health_smoke():
    """Verify ASGI telemetry middleware and /health respond 200 without TypeError."""
    with TestClient(app) as client:
        res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body.get("status") in {"ok", "degraded"}
