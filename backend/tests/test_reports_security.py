from __future__ import annotations

import base64
import struct
import uuid
import zlib

from app.config import settings
from app.services.security import OPERATOR_COOKIE_NAME
from app.services.supabase_db import report_store, sanitize_uploaded_image_base64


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

    # Also verify legacy PII keys or operator notes in stored records are stripped on public read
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
            "operatorNotes": "Internal secret op note",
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
        assert "operatorNotes" not in item
        assert "clientReportId" not in item


def test_image_exif_and_png_metadata_stripped_on_upload(isolated_client):
    # Minimal valid JPEG with APP1 EXIF segment containing fake GPS tag bytes
    exif_segment = b"\xff\xe1\x00\x10Exif\x00\x00GPS_LAT=19.01"
    raw_jpeg = b"\xff\xd8" + exif_segment + b"\xff\xda\x00\x08\x01\x01\x00\x00?\x00\xd2\xcf\x20\xff\xd9"
    data_uri = "data:image/jpeg;base64," + base64.b64encode(raw_jpeg).decode("ascii")
    cleaned = sanitize_uploaded_image_base64(data_uri)
    assert cleaned is not None
    cleaned_raw = base64.b64decode(cleaned.split(",", 1)[1])
    assert b"Exif" not in cleaned_raw
    assert b"GPS_LAT" not in cleaned_raw
    assert cleaned_raw.startswith(b"\xff\xd8")

    # Minimal valid PNG with tEXt metadata chunk
    def _png_chunk(ctype: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", zlib.crc32(ctype + data) & 0xFFFFFFFF)

    ihdr = _png_chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
    text = _png_chunk(b"tEXt", b"Camera\x00PrivateEXIFLocation")
    idat = _png_chunk(b"IDAT", zlib.compress(b"\x00\x00\x00\x00"))
    iend = _png_chunk(b"IEND", b"")
    raw_png = b"\x89PNG\r\n\x1a\n" + ihdr + text + idat + iend
    png_cleaned = sanitize_uploaded_image_base64("data:image/png;base64," + base64.b64encode(raw_png).decode("ascii"))
    assert png_cleaned is not None
    png_bytes = base64.b64decode(png_cleaned.split(",", 1)[1])
    assert b"tEXt" not in png_bytes
    assert b"PrivateEXIFLocation" not in png_bytes
    assert b"IDAT" in png_bytes


def test_mumbai_bbox_and_depth_validation(isolated_client):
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
    assert first_data["report"]["verified"] is False

    second = isolated_client.post("/api/reports", json=payload)
    assert second.status_code == 200
    second_data = second.json()
    assert second_data["deduplicated"] is True
    assert second_data["report"]["id"] == first_data["report"]["id"]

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


def test_report_rate_limiting_and_untrusted_xff_ignored(isolated_client):
    limit = settings.report_rate_limit_per_min
    for i in range(limit):
        resp = isolated_client.post(
            "/api/reports",
            headers={"X-Forwarded-For": f"10.0.0.{i + 10}"},  # untrusted testclient peer -> XFF ignored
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
        headers={"X-Forwarded-For": "10.0.0.250"},
        json={
            "clientReportId": "rate-test-overflow",
            "lat": 19.20,
            "lng": 72.86,
            "locationName": "Overflow Spot",
            "reportedDepthCm": 25,
        },
    )
    assert blocked.status_code == 429


def test_operator_cookie_auth_csrf_cors_and_prod_fail_closed(isolated_client):
    no_auth = isolated_client.get("/api/civic-playbook?offline_mode=true")
    assert no_auth.status_code == 401

    bad_auth = isolated_client.get(
        "/api/civic-playbook?offline_mode=true",
        headers={"X-Operator-Token": "wrong-passcode"},
    )
    assert bad_auth.status_code == 403

    # Login sets HttpOnly cookie, rejecting bad passcodes
    bad_login = isolated_client.post("/api/auth/operator-login", json={"passcode": "bad"})
    assert bad_login.status_code == 401

    good_login = isolated_client.post(
        "/api/auth/operator-login", json={"passcode": settings.operator_passcode}
    )
    assert good_login.status_code == 200
    assert good_login.json()["authenticated"] is True
    assert OPERATOR_COOKIE_NAME in good_login.cookies
    assert "httponly" in good_login.headers.get("set-cookie", "").lower()

    # Cookie-authenticated GET works without bearer token header
    sess = isolated_client.get("/api/auth/operator-session")
    assert sess.status_code == 200
    assert sess.json()["authenticated"] is True

    ok_playbook = isolated_client.get("/api/civic-playbook?offline_mode=true")
    assert ok_playbook.status_code == 200

    # Cookie-authenticated mutation MUST block untrusted Origin CSRF even with valid cookie
    csrf_bad = isolated_client.post(
        "/api/incidents",
        headers={"Origin": "https://evil.example.com"},
        json={"title": "CSRF Test", "locationName": "Hindmata", "lat": 19.01, "lng": 72.84},
    )
    assert csrf_bad.status_code == 403

    # Trusted Origin passes CSRF verification
    csrf_ok = isolated_client.post(
        "/api/incidents",
        headers={"Origin": "http://localhost:3000"},
        json={"title": "Trusted UI Incident", "locationName": "Hindmata", "lat": 19.01, "lng": 72.84},
    )
    assert csrf_ok.status_code == 200

    # Logout clears cookie
    logout = isolated_client.post("/api/auth/operator-logout", headers={"Origin": "http://localhost:3000"})
    assert logout.status_code == 200
    assert isolated_client.get("/api/civic-playbook?offline_mode=true").status_code == 401

    # Production mode MUST fail closed (503) if operator secrets are unset
    orig_env, orig_pw = settings.app_env, settings.operator_passcode
    try:
        settings.app_env = "production"
        settings.operator_passcode = ""
        fail_closed = isolated_client.post("/api/auth/operator-login", json={"passcode": ""})
        assert fail_closed.status_code == 503
    finally:
        settings.app_env = orig_env
        settings.operator_passcode = orig_pw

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


def test_operator_session_expiry_and_invalid_cookie_rejected(isolated_client, monkeypatch):
    from app.services import security as sec_mod

    login = isolated_client.post("/api/auth/operator-login", json={"passcode": settings.operator_passcode})
    assert login.status_code == 200
    cookie_val = login.cookies.get(OPERATOR_COOKIE_NAME)
    assert cookie_val

    # Tampered cookie must fail verification and be rejected on protected routes
    isolated_client.cookies.set(OPERATOR_COOKIE_NAME, cookie_val + "tamper")
    assert isolated_client.get("/api/auth/operator-session").json()["authenticated"] is False
    assert isolated_client.get("/api/incidents").status_code == 401

    # Expired cookie past TTL must also fail
    isolated_client.cookies.set(OPERATOR_COOKIE_NAME, cookie_val)
    assert isolated_client.get("/api/incidents").status_code == 200
    future = sec_mod.time.time() + float(sec_mod.settings.operator_session_ttl_seconds + 60)
    monkeypatch.setattr(sec_mod.time, "time", lambda: future)
    assert isolated_client.get("/api/auth/operator-session").json()["authenticated"] is False
    assert isolated_client.get("/api/incidents").status_code == 401


def test_upvote_self_confirm_duplicate_and_rate_limit(isolated_client):
    from fastapi.testclient import TestClient
    from app.main import app

    # Unauthenticated client without fg_device_token cookie cannot upvote
    assert isolated_client.post("/api/reports/rep-seed-hindmata/upvote").status_code == 403

    # Creator client submits report -> receives signed fg_device_token cookie -> self-confirm MUST be rejected (403)
    create_res = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "creator-upvote-test-1",
            "lat": 19.0182,
            "lng": 72.8471,
            "locationName": "Hindmata Flyover North",
            "hazardType": "waterlogging",
            "reportedDepthCm": 22.0,
            "description": "Self upvote test",
        },
    )
    assert create_res.status_code == 200
    rep_id = create_res.json()["report"]["id"]
    assert "fg_device_token" in isolated_client.cookies
    self_up = isolated_client.post(f"/api/reports/{rep_id}/upvote")
    assert self_up.status_code == 403

    # Second distinct citizen session obtains cookie via GET /api/reports -> 1st upvote succeeds, 2nd returns 409
    with TestClient(app) as peer_client:
        assert peer_client.get("/api/reports").status_code == 200
        assert "fg_device_token" in peer_client.cookies
        up1 = peer_client.post(f"/api/reports/{rep_id}/upvote")
        assert up1.status_code == 200
        assert up1.json()["report"]["upvotes"] == 2

        up_dup = peer_client.post(f"/api/reports/{rep_id}/upvote")
        assert up_dup.status_code == 409

        # Flooding upvote endpoint beyond rate limit must trigger 429
        hit_429 = False
        for _ in range(settings.report_rate_limit_per_min + 2):
            r = peer_client.post("/api/reports/rep-seed-hindmata/upvote")
            if r.status_code == 429:
                hit_429 = True
                break
        assert hit_429 is True
