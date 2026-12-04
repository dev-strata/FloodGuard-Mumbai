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
    from fastapi.testclient import TestClient
    from app.main import app
    with TestClient(app) as anon:
        assert anon.get("/api/civic-playbook?offline_mode=true").status_code == 401
    no_auth = isolated_client.get("/api/civic-playbook?offline_mode=true")
    assert no_auth.status_code == 403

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
    assert isolated_client.get("/api/civic-playbook?offline_mode=true").status_code == 403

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
    assert isolated_client.get("/api/incidents").status_code == 403

    # Expired cookie past TTL must also fail
    isolated_client.cookies.set(OPERATOR_COOKIE_NAME, cookie_val)
    assert isolated_client.get("/api/incidents").status_code == 200
    future = sec_mod.time.time() + float(sec_mod.settings.operator_session_ttl_seconds + 60)
    monkeypatch.setattr(sec_mod.time, "time", lambda: future)
    assert isolated_client.get("/api/auth/operator-session").json()["authenticated"] is False
    assert isolated_client.get("/api/incidents").status_code == 403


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
        peer_client.headers["Authorization"] = isolated_client.headers["Authorization"]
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


def test_auth_audit_events_rate_limiting_and_health_contract(isolated_client):
    from app.services.security import auth_rate_limiter

    auth_rate_limiter.reset()
    # 1. Invalid login records audit event without leaking secret and eventually hits 429 rate limit
    bad_attempt = isolated_client.post("/api/auth/operator-login", json={"passcode": "wrong-secret-xyz"})
    assert bad_attempt.status_code == 401

    hit_429 = False
    for _ in range(settings.auth_rate_limit_per_min + 2):
        r = isolated_client.post("/api/auth/operator-login", json={"passcode": "wrong-secret-xyz"})
        if r.status_code == 429:
            hit_429 = True
            break
    assert hit_429 is True

    # 2. Reset auth rate limiter and authenticate cleanly -> logs operator_login_succeeded & logout
    auth_rate_limiter.reset()
    good_login = isolated_client.post("/api/auth/operator-login", json={"passcode": settings.operator_passcode})
    assert good_login.status_code == 200
    audit_after_login = isolated_client.get("/api/audit-log").json()
    actions = [e["action"] for e in audit_after_login["entries"]]
    assert "operator_login_succeeded" in actions
    assert "operator_login_failed" in actions
    for entry in audit_after_login["entries"]:
        assert settings.operator_passcode not in entry["notes"]
        assert "wrong-secret-xyz" not in entry["notes"]

    # Persistence snapshot includes explicit boolean supabaseConfigured
    assert "supabaseConfigured" in audit_after_login["securitySummary"]["persistence"]
    assert audit_after_login["securitySummary"]["persistence"]["supabaseConfigured"] is False

    # Logout logs operator_logout and clears cookie
    logout = isolated_client.post("/api/auth/operator-logout", headers={"Origin": "http://localhost:3000"})
    assert logout.status_code == 200
    assert isolated_client.get("/api/auth/operator-session").json()["authenticated"] is False

    # 3. Lightweight /health returns real graph counts and persistence flags
    health = isolated_client.get("/health").json()
    assert health["status"] == "ok"
    assert health["degraded"] is False
    assert health["graphLoaded"] is True
    assert health["nodes"] == 1183
    assert health["edges"] == 1968
    assert health["dbReadFailures"] == 0


def test_omitted_depth_defaults_to_none_not_zero(isolated_client):
    resp = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "omitted-depth-check-1",
            "lat": 19.0180,
            "lng": 72.8475,
            "locationName": "Dadar Omitted Depth Spot",
            "hazardType": "waterlogging",
            "depthUnknown": True,
            "description": "Depth omitted cleanly",
        },
    )
    assert resp.status_code == 200
    rep = resp.json()["report"]
    assert rep["depthUnknown"] is True
    assert rep["reportedDepthCm"] is None

    # Omitting BOTH reportedDepthCm and depthUnknown MUST normalize to depthUnknown=True, reportedDepthCm=None (never 0.0)
    resp_both_omitted = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "omitted-both-depth-check-2",
            "lat": 19.0290,
            "lng": 72.8510,
            "locationName": "Matunga Omitted Depth Spot",
            "hazardType": "waterlogging",
            "description": "Both depth fields omitted",
        },
    )
    assert resp_both_omitted.status_code == 200
    rep2 = resp_both_omitted.json()["report"]
    assert rep2["depthUnknown"] is True
    assert rep2["reportedDepthCm"] is None

    # Conflicting payload (depthUnknown=True AND reportedDepthCm supplied) MUST be rejected with 422
    conflict = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "conflicting-depth-check-3",
            "lat": 19.0350,
            "lng": 72.8520,
            "locationName": "Sion Conflicting Spot",
            "reportedDepthCm": 25.0,
            "depthUnknown": True,
            "description": "Contradictory",
        },
    )
    assert conflict.status_code == 422


def test_upvote_rejects_expired_resolved_and_rejected_reports(isolated_client):
    from datetime import datetime, timedelta
    from fastapi.testclient import TestClient
    from app.main import app
    from app.services.supabase_db import IST, report_store

    c_res = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "ineligible-upvote-res-1",
            "lat": 19.0800,
            "lng": 72.8410,
            "locationName": "Santacruz Resolved Spot",
            "reportedDepthCm": 20.0,
            "description": "Wait resolve",
        },
    ).json()["report"]

    c_rej = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "ineligible-upvote-rej-2",
            "lat": 19.0920,
            "lng": 72.8430,
            "locationName": "Vile Parle Rejected Spot",
            "reportedDepthCm": 15.0,
            "description": "Wait reject",
        },
    ).json()["report"]

    c_exp = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "ineligible-upvote-exp-3",
            "lat": 19.1050,
            "lng": 72.8450,
            "locationName": "Andheri Expired Spot",
            "reportedDepthCm": 18.0,
            "description": "Wait expire",
        },
    ).json()["report"]

    # Operator resolves first report and dismisses second
    isolated_client.post(
        f"/api/reports/{c_res['id']}/transition",
        headers={"X-Operator-Token": settings.operator_passcode},
        json={"targetStatus": "resolved", "operatorNotes": "Cleared"},
    )
    isolated_client.post(
        f"/api/reports/{c_rej['id']}/transition",
        headers={"X-Operator-Token": settings.operator_passcode},
        json={"targetStatus": "rejected", "operatorNotes": "False report"},
    )
    # Expire third report in memory store
    for r in report_store._memory_reports:
        if r["id"] == c_exp["id"]:
            r["expiresAt"] = (datetime.now(IST) - timedelta(minutes=10)).isoformat()

    with TestClient(app) as peer:
        peer.headers["Authorization"] = isolated_client.headers["Authorization"]
        assert peer.get("/api/reports").status_code == 200
        assert peer.post(f"/api/reports/{c_res['id']}/upvote").status_code == 409
        assert peer.post(f"/api/reports/{c_rej['id']}/upvote").status_code == 409
        assert peer.post(f"/api/reports/{c_exp['id']}/upvote").status_code == 409


def test_auto_corroboration_failure_does_not_mask_reported_state(isolated_client, monkeypatch):
    # Create first report normally
    r1 = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "auto-corr-fail-1",
            "lat": 19.0706,
            "lng": 72.8369,
            "locationName": "Khar Subway Corroboration Base",
            "reportedDepthCm": 30.0,
            "description": "Witness 1",
        },
    )
    assert r1.status_code == 200

    # Simulate transition RPC failure during second nearby report auto-corroboration
    from app.services.storage_utils import DatabasePersistenceError
    orig_transition = report_store.transition_status
    def _failing_corrob(*_args, **_kwargs):
        raise DatabasePersistenceError("Simulated corroboration RPC outage")
    monkeypatch.setattr(report_store, "transition_status", _failing_corrob)

    r2 = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "auto-corr-fail-2",
            "lat": 19.0725,
            "lng": 72.8375,
            "locationName": "Khar Subway Corroboration Peer",
            "reportedDepthCm": 35.0,
            "description": "Witness 2",
        },
    )
    assert r2.status_code == 200
    assert r2.json()["report"]["evidenceStatus"] == "reported"
    monkeypatch.setattr(report_store, "transition_status", orig_transition)


def test_civic_emergency_role_isolation(isolated_client, monkeypatch):
    from fastapi.testclient import TestClient
    from app.main import app

    monkeypatch.setattr(settings, "emergency_passcode", "emerg-test-passcode")
    civic_headers = {"X-Operator-Token": settings.operator_passcode}
    emerg_headers = {"X-Operator-Token": settings.emergency_passcode}
    auto_headers = {"X-Automation-Token": settings.n8n_service_token}

    # 1. Unauthenticated requests receive 401
    with TestClient(app) as anon:
        assert anon.get("/api/civic-playbook?offline_mode=true").status_code == 401
        assert anon.get("/api/medical-isolation?offline_mode=true").status_code == 401
        assert anon.get("/api/audit-log").status_code == 401
        assert anon.get("/api/admin/outbox").status_code == 401
        assert anon.get("/api/notifications/admin/deliveries").status_code == 401
        assert anon.get("/api/notifications/operator?workspace=civic").status_code == 401
        assert anon.get("/api/incidents").status_code == 401

    # 2. Citizen JWT and automation token cannot bypass operator authorization (403)
    assert isolated_client.get("/api/civic-playbook?offline_mode=true").status_code == 403
    assert isolated_client.get("/api/medical-isolation?offline_mode=true").status_code == 403
    assert isolated_client.get("/api/civic-playbook?offline_mode=true", headers=auto_headers).status_code == 403
    assert isolated_client.get("/api/medical-isolation?offline_mode=true", headers=auto_headers).status_code == 403

    # 3. Civic-only endpoints allow Civic (200) and reject Emergency (403)
    for path in (
        "/api/civic-playbook?offline_mode=true",
        "/api/audit-log",
        "/api/admin/outbox",
        "/api/notifications/admin/deliveries",
        "/api/notifications/operator?workspace=civic",
    ):
        assert isolated_client.get(path, headers=civic_headers).status_code == 200
        assert isolated_client.get(path, headers=emerg_headers).status_code == 403

    # 4. Emergency-only endpoints allow Emergency (200) and reject Civic (403)
    for path in (
        "/api/medical-isolation?offline_mode=true",
        "/api/notifications/operator?workspace=emergency",
    ):
        assert isolated_client.get(path, headers=emerg_headers).status_code == 200
        assert isolated_client.get(path, headers=civic_headers).status_code == 403

    # 5. Explicitly shared endpoints allow both Civic and Emergency (200)
    assert isolated_client.get("/api/incidents", headers=civic_headers).status_code == 200
    assert isolated_client.get("/api/incidents", headers=emerg_headers).status_code == 200


def test_promote_triage_accepts_partial_freshness_and_sensor_ingest_returns_in_prod(
    isolated_client, monkeypatch
):
    from unittest.mock import MagicMock
    from app.services.sensors import sensor_store

    civic_headers = {"X-Operator-Token": settings.operator_passcode}

    # 1. Promote Triage with aggregate dataFreshness="partial" must succeed (not HTTP 422)
    res = isolated_client.post(
        "/api/incidents",
        headers=civic_headers,
        json={
            "title": "Haji Ali / Worli Sea Face Lowland",
            "locationName": "Haji Ali / Worli Sea Face Lowland",
            "ward": "G/S",
            "lat": 18.9827,
            "lng": 72.8124,
            "severity": "high",
            "triggerReason": "Coastal low-lying corridor screening",
            "dataFreshness": "partial",
        },
    )
    assert res.status_code == 200
    assert res.json()["incident"]["dataFreshness"] == "partial"

    # 2. Sensor ingestion with configured Supabase client in production must return without RuntimeError
    mock_client = MagicMock()
    mock_client.table.return_value.insert.return_value.execute.return_value.data = []
    orig_client = sensor_store._client
    orig_env = settings.app_env
    try:
        sensor_store._client = mock_client
        settings.app_env = "production"
        reading = sensor_store.ingest_reading(
            {
                "deviceId": "SIM-HINDMATA-01",
                "locationName": "Hindmata Flyover",
                "lat": 19.0076,
                "lng": 72.8424,
                "depthCm": 48.0,
                "thresholdCm": 25.0,
            },
            actor="civic_operator",
        )
        assert reading["deviceId"] == "SIM-HINDMATA-01"
        assert reading["isSimulated"] is True
    finally:
        sensor_store._client = orig_client
        settings.app_env = orig_env
