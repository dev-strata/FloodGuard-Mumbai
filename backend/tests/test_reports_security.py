from __future__ import annotations

import uuid

from app.config import settings
from app.services.supabase_db import report_store


def test_pii_fields_rejected_and_never_stored(isolated_client):
    payload = {
        "lat": 19.0178,
        "lng": 72.8478,
        "locationName": "Dadar TT Circle",
        "hazardType": "waterlogging",
        "reportedDepthCm": 28,
        "description": "Water rising near pillar",
        "vehicleStuck": False,
        "reporterName": "Aarav Kulkarni",
        "contactNumber": "+91 98200 12345",
    }
    resp = isolated_client.post("/api/reports", json=payload)
    assert resp.status_code == 422

    # Also verify legacy PII keys in stored records are stripped on read
    report_store._memory_reports.append(
        {
            "id": "legacy-pii-row",
            "lat": 19.05,
            "lng": 72.85,
            "locationName": "Legacy Spot",
            "ward": "H/W",
            "hazardType": "waterlogging",
            "reportedDepthCm": 18.0,
            "severity": "caution",
            "description": "Legacy",
            "vehicleStuck": False,
            "reporterName": "Should Strip",
            "contactNumber": "+91 99999 00000",
            "upvotes": 1,
            "verified": False,
            "createdAt": "2099-01-01T00:00:00+05:30",
            "expiresAt": "2099-01-01T03:00:00+05:30",
        }
    )
    list_resp = isolated_client.get("/api/reports")
    assert list_resp.status_code == 200
    for item in list_resp.json()["reports"]:
        assert "reporterName" not in item
        assert "contactNumber" not in item
        assert "reporter_name" not in item
        assert "contact_number" not in item


def test_mumbai_bbox_and_depth_validation(isolated_client):
    # Outside Greater Mumbai (New Delhi)
    bad_bbox = isolated_client.post(
        "/api/reports",
        json={
            "lat": 28.6139,
            "lng": 77.2090,
            "locationName": "Connaught Place",
            "reportedDepthCm": 30,
        },
    )
    assert bad_bbox.status_code == 422

    # Unphysical depth (> 250 cm)
    bad_depth = isolated_client.post(
        "/api/reports",
        json={
            "lat": 19.05,
            "lng": 72.85,
            "locationName": "Bandra West",
            "reportedDepthCm": 450,
        },
    )
    assert bad_depth.status_code == 422


def test_client_report_id_deduplication_and_spatial_duplicate_guard(isolated_client):
    cid = str(uuid.uuid4())
    payload = {
        "clientReportId": cid,
        "lat": 19.1197,
        "lng": 72.8464,
        "locationName": "Andheri Subway East",
        "hazardType": "subway_flood",
        "reportedDepthCm": 42,
        "description": "Subway waterlogged",
        "vehicleStuck": True,
    }
    first = isolated_client.post("/api/reports", json=payload)
    assert first.status_code == 200, first.text
    first_data = first.json()
    assert first_data["deduplicated"] is False
    assert first_data["report"]["verified"] is False  # Never auto-verified on submit

    # Same clientReportId -> idempotent return, not a duplicate insert
    second = isolated_client.post("/api/reports", json=payload)
    assert second.status_code == 200
    second_data = second.json()
    assert second_data["deduplicated"] is True
    assert second_data["report"]["id"] == first_data["report"]["id"]

    # Different/missing clientReportId at exact same spot & depth within 5 min -> 409 Conflict
    spam_payload = {
        "lat": 19.1198,
        "lng": 72.8465,
        "locationName": "Andheri Subway East",
        "hazardType": "subway_flood",
        "reportedDepthCm": 41,
        "description": "Same water",
        "vehicleStuck": True,
    }
    spam_resp = isolated_client.post("/api/reports", json=spam_payload)
    assert spam_resp.status_code == 409


def test_report_rate_limiting(isolated_client):
    limit = settings.report_rate_limit_per_min
    for i in range(limit):
        resp = isolated_client.post(
            "/api/reports",
            json={
                "clientReportId": f"rate-test-{i}",
                "lat": 18.92 + (i * 0.015),
                "lng": 72.82 + (i * 0.005),
                "locationName": f"Corridor Spot {i}",
                "reportedDepthCm": 15 + i,
                "description": "Rate limit check",
            },
        )
        assert resp.status_code == 200, resp.text

    blocked = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "rate-test-overflow",
            "lat": 19.20,
            "lng": 72.86,
            "locationName": "Overflow Spot",
            "reportedDepthCm": 25,
        },
    )
    assert blocked.status_code == 429


def test_operator_auth_guard_and_cors(isolated_client):
    # Unauthenticated civic playbook must return 401
    no_auth = isolated_client.get("/api/civic-playbook?offline_mode=true")
    assert no_auth.status_code == 401

    # Wrong token must return 403
    bad_auth = isolated_client.get(
        "/api/civic-playbook?offline_mode=true",
        headers={"X-Operator-Token": "wrong-passcode"},
    )
    assert bad_auth.status_code == 403

    # Verify endpoint rejects wrong passcode and accepts configured passcode
    bad_login = isolated_client.post("/api/auth/operator-verify", json={"passcode": "bad"})
    assert bad_login.status_code == 401
    good_login = isolated_client.post(
        "/api/auth/operator-verify", json={"passcode": settings.operator_passcode}
    )
    assert good_login.status_code == 200
    assert good_login.json()["authenticated"] is True

    # Valid token accesses civic playbook
    ok_auth = isolated_client.get(
        "/api/civic-playbook?offline_mode=true",
        headers={"X-Operator-Token": settings.operator_passcode},
    )
    assert ok_auth.status_code == 200
    assert "actions" in ok_auth.json()

    # CORS allows localhost:3000 and rejects untrusted origin
    ok_cors = isolated_client.options(
        "/health",
        headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET"},
    )
    assert ok_cors.headers.get("access-control-allow-origin") == "http://localhost:3000"

    bad_cors = isolated_client.options(
        "/health",
        headers={"Origin": "https://evil.example.com", "Access-Control-Request-Method": "GET"},
    )
    assert bad_cors.headers.get("access-control-allow-origin") != "https://evil.example.com"
