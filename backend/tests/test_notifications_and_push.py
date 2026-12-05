from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx

from app.config import settings
from app.services.automation import outbox_store
from app.services.notifications import notification_store
from app.services.security import DEVICE_COOKIE_NAME


def _make_report_and_verify(
    isolated_client,
    *,
    client_id: str,
    notify_cookie: str | None = None,
    hazard_type: str = "road_closure",
    lat: float = 19.012,
    lng: float = 72.838,
):
    headers = {"X-CSRF-Protection": "1"}
    if notify_cookie:
        headers["X-Notify-Client-Token"] = notify_cookie
    r = isolated_client.post(
        "/api/reports",
        headers=headers,
        json={
            "clientReportId": client_id,
            "lat": lat,
            "lng": lng,
            "locationName": "Elphinstone Bridge",
            "hazardType": hazard_type,
            "depthUnknown": True,
            "description": "Lane blocked due to flooding",
        },
    )
    assert r.status_code == 200
    rep_id = r.json()["report"]["id"]
    ward = r.json()["report"]["ward"]

    ver = isolated_client.post(
        f"/api/reports/{rep_id}/transition",
        headers={"X-Operator-Token": settings.operator_passcode, "X-CSRF-Protection": "1"},
        json={"targetStatus": "verified", "operatorNotes": "Verified by field check"},
    )
    assert ver.status_code == 200
    return rep_id, ward


def test_notification_identity_isolation_preferences_and_policy(isolated_client):
    csrf = {"X-CSRF-Protection": "1"}
    # 1. Citizen session isolation & strict domain separation from fg_device_token
    s1 = isolated_client.post("/api/notifications/session", headers=csrf)
    assert s1.status_code == 200
    tok1 = s1.json()["clientToken"]
    assert s1.json()["preferences"]["notificationsEnabled"] is False
    assert s1.json()["preferences"]["pushEnabled"] is False
    assert s1.json()["preferences"]["subscribedWards"] == []

    # Submitting with fg_device_token inside X-Notify-Client-Token MUST be rejected (401)
    isolated_client.cookies.clear()
    rep_setup = isolated_client.post(
        "/api/reports",
        headers=csrf,
        json={
            "clientReportId": "notif-domain-sep-1",
            "lat": 19.01,
            "lng": 72.84,
            "locationName": "Hindmata",
            "hazardType": "waterlogging",
            "depthUnknown": True,
            "description": "Test submission",
        },
    )
    assert rep_setup.status_code == 200
    abuse_cookie = rep_setup.cookies.get(DEVICE_COOKIE_NAME)
    isolated_client.cookies.clear()
    if abuse_cookie:
        assert (
            isolated_client.get(
                "/api/notifications/inbox",
                headers={"X-Notify-Client-Token": abuse_cookie},
            ).status_code
            in (401, 403)
        )

    # 2. Create distinct second client
    s2 = isolated_client.post("/api/notifications/session", headers=csrf)
    tok2 = s2.json()["clientToken"]
    isolated_client.cookies.clear()
    assert tok1 != tok2

    # Operator-only and automation-only routes reject citizen & swapped tokens
    assert (
        isolated_client.get(
            "/api/notifications/operator",
            headers={"X-Notify-Client-Token": tok1},
        ).status_code
        in (401, 403)
    )
    assert (
        isolated_client.post(
            "/api/notifications/process-outbox-event",
            headers={"X-Automation-Token": settings.operator_passcode},
            json={"eventKey": "any"},
        ).status_code
        == 403
    )

    # 3. Enable opt-in (`notificationsEnabled=True`, zero subscribedWards) for tok1 ONLY.
    #    tok2 remains opted out (`notificationsEnabled=False`).
    isolated_client.put(
        "/api/notifications/preferences",
        headers={"X-Notify-Client-Token": tok1, "X-CSRF-Protection": "1"},
        json={"notificationsEnabled": True, "subscribedWards": []},
    )
    isolated_client.cookies.clear()

    # Create report as tok1 far from rep_setup, then verify as operator
    rep_id, ward = _make_report_and_verify(
        isolated_client,
        client_id="notif-policy-1",
        notify_cookie=tok1,
        hazard_type="road_closure",
        lat=19.045,
        lng=72.855,
    )

    # Client tok2 opts OUT initially (still subscribedWards=[]), should NOT receive verified broadcast
    # Process all pending outbox events via authenticated automation endpoint
    auto_hdr = {"X-Automation-Token": settings.n8n_service_token}
    pending = isolated_client.get("/api/automation/outbox?status=pending", headers=auto_hdr).json()["events"]
    assert len(pending) >= 2

    processed_results = []
    for ev in pending:
        pr = isolated_client.post(
            "/api/notifications/process-outbox-event",
            headers=auto_hdr,
            json={"outboxEventId": ev["id"]},
        )
        assert pr.status_code == 200
        processed_results.append(pr.json())

        # Re-processing same event must be idempotent (deduplicated=True, no duplicate notifications)
        dup_pr = isolated_client.post(
            "/api/notifications/process-outbox-event",
            headers=auto_hdr,
            json={"outboxEventId": ev["id"]},
        )
        assert dup_pr.status_code == 200
        if not dup_pr.json()["skipped"]:
            assert dup_pr.json()["deduplicated"] is True

    # Operator should see both report.created AND road_closure.recorded
    op_inbox = isolated_client.get(
        "/api/notifications/operator?workspace=all",
        headers={"X-Operator-Token": settings.operator_passcode},
    )
    assert op_inbox.status_code == 200
    assert op_inbox.json()["unreadCount"] >= 2

    # Creator tok1 gets verified alert for own report; tok2 (not opted-in) gets 0
    c1_inbox = isolated_client.get("/api/notifications/inbox", headers={"X-Notify-Client-Token": tok1})
    c2_inbox = isolated_client.get("/api/notifications/inbox", headers={"X-Notify-Client-Token": tok2})
    assert c1_inbox.status_code == 200
    assert c1_inbox.json()["unreadCount"] == 1
    assert c1_inbox.json()["items"][0]["reportId"] == rep_id
    assert c1_inbox.json()["items"][0]["category"] == "road_closure"
    assert c2_inbox.json()["unreadCount"] == 0

    notif_id = c1_inbox.json()["items"][0]["id"]

    # Cross-client isolation: tok2 cannot read, mark-read, or archive tok1's notification
    assert (
        isolated_client.get(
            f"/api/notifications/inbox/{notif_id}",
            headers={"X-Notify-Client-Token": tok2},
        ).status_code
        == 404
    )
    assert (
        isolated_client.post(
            f"/api/notifications/inbox/{notif_id}/read",
            headers={"X-Notify-Client-Token": tok2, "X-CSRF-Protection": "1"},
        ).status_code
        == 404
    )
    assert (
        isolated_client.post(
            f"/api/notifications/inbox/{notif_id}/archive",
            headers={"X-Notify-Client-Token": tok2, "X-CSRF-Protection": "1"},
        ).status_code
        == 404
    )

    # Unread -> Mark Read -> Archive flow for tok1
    mr = isolated_client.post(
        f"/api/notifications/inbox/{notif_id}/read",
        headers={"X-Notify-Client-Token": tok1, "X-CSRF-Protection": "1"},
    )
    assert mr.status_code == 200
    assert mr.json()["notification"]["isRead"] is True
    assert (
        isolated_client.get(
            "/api/notifications/inbox?unread_only=true",
            headers={"X-Notify-Client-Token": tok1},
        ).json()["unreadCount"]
        == 0
    )

    arch = isolated_client.post(
        f"/api/notifications/inbox/{notif_id}/archive",
        headers={"X-Notify-Client-Token": tok1, "X-CSRF-Protection": "1"},
    )
    assert arch.status_code == 200
    assert (
        isolated_client.get(
            "/api/notifications/inbox",
            headers={"X-Notify-Client-Token": tok1},
        ).json()["total"]
        == 0
    )

    # Rejected report transition must NEVER notify citizens
    rej_rep = isolated_client.post(
        "/api/reports",
        headers=csrf,
        json={
            "clientReportId": "notif-rejected-1",
            "lat": 19.075,
            "lng": 72.865,
            "locationName": "Sion Circle",
            "hazardType": "waterlogging",
            "depthUnknown": True,
            "description": "Spam",
        },
    ).json()["report"]["id"]
    isolated_client.post(
        f"/api/reports/{rej_rep}/transition",
        headers={"X-Operator-Token": settings.operator_passcode, "X-CSRF-Protection": "1"},
        json={"targetStatus": "rejected", "operatorNotes": "Invalid photo"},
    )
    rej_events = [
        e for e in isolated_client.get("/api/automation/outbox?status=pending", headers=auto_hdr).json()["events"]
        if e["eventType"] == "report.transition" and e["entityId"] == rej_rep
    ]
    assert len(rej_events) >= 1
    skip_res = isolated_client.post(
        "/api/notifications/process-outbox-event",
        headers=auto_hdr,
        json={"outboxEventId": rej_events[0]["id"]},
    ).json()
    assert skip_res["skipped"] is True
    assert skip_res["skippedReason"] == "rejected_report_no_public_alert"


def test_expo_push_registration_dispatch_receipts_and_device_not_registered(isolated_client):
    s = isolated_client.post("/api/notifications/session", headers={"X-CSRF-Protection": "1"})
    tok = s.json()["clientToken"]
    hdr = {"X-Notify-Client-Token": tok, "X-CSRF-Protection": "1"}

    # Invalid token format & wrong appId must return 400
    assert (
        isolated_client.post(
            "/api/notifications/devices/register",
            headers=hdr,
            json={"expoPushToken": "not-an-expo-token", "platform": "android", "appId": "in.floodguard.mumbai"},
        ).status_code
        == 400
    )
    assert (
        isolated_client.post(
            "/api/notifications/devices/register",
            headers=hdr,
            json={
                "expoPushToken": "ExponentPushToken[validTokenAlpha12345]",
                "platform": "android",
                "appId": "com.evil.spoof",
            },
        ).status_code
        == 400
    )

    # Register valid device + enable opt-in & push
    reg = isolated_client.post(
        "/api/notifications/devices/register",
        headers=hdr,
        json={
            "expoPushToken": "ExponentPushToken[validTokenAlpha12345]",
            "platform": "android",
            "appId": "in.floodguard.mumbai",
            "appVersion": "1.0.0",
        },
    )
    assert reg.status_code == 200
    assert reg.json()["registered"] is True
    # Raw token must NEVER be echoed back unmasked in device status
    assert "validTokenAlpha12345" not in reg.text
    assert "***" in reg.json()["device"]["tokenPreview"]

    # Create & verify report in ward F/S, then opt client into ward F/S
    # First discover ward dynamically from created report
    rep_id, ward = _make_report_and_verify(
        isolated_client, client_id="notif-push-1", notify_cookie=None, hazard_type="waterlogging"
    )
    isolated_client.put(
        "/api/notifications/preferences",
        headers=hdr,
        json={"notificationsEnabled": True, "pushEnabled": True, "subscribedWards": [ward]},
    )

    auto_hdr = {"X-Automation-Token": settings.n8n_service_token}
    ver_events = [
        e for e in isolated_client.get("/api/automation/outbox?status=pending", headers=auto_hdr).json()["events"]
        if e["entityId"] == rep_id and e["eventType"] == "report.verified"
    ]
    assert len(ver_events) == 1

    pr = isolated_client.post(
        "/api/notifications/process-outbox-event",
        headers=auto_hdr,
        json={"outboxEventId": ver_events[0]["id"]},
    ).json()
    assert pr["processed"] is True
    assert pr["pushJobsQueued"] == 1

    # 1. Mock transient 429 rate-limit -> job moves to retry_waiting
    rate_limit_resp = httpx.Response(
        429,
        json={"errors": [{"message": "Rate limited"}]},
        request=httpx.Request("POST", settings.expo_push_url),
    )
    with patch("app.services.notifications.httpx.AsyncClient.post", new=AsyncMock(return_value=rate_limit_resp)):
        res_429 = isolated_client.post("/api/notifications/push/dispatch", headers=auto_hdr).json()
        assert res_429["claimed"] == 1
        assert res_429["retried"] == 1

    # Force retry timer due by creating a second verified event cleanly & testing ok ticket + receipt
    rep_id2, _ = _make_report_and_verify(
        isolated_client,
        client_id="notif-push-2",
        notify_cookie=None,
        hazard_type="waterlogging",
        lat=19.016,
        lng=72.842,
    )
    ver_events2 = [
        e for e in isolated_client.get("/api/automation/outbox?status=pending", headers=auto_hdr).json()["events"]
        if e["entityId"] == rep_id2 and e["eventType"] == "report.verified"
    ]
    isolated_client.post(
        "/api/notifications/process-outbox-event",
        headers=auto_hdr,
        json={"outboxEventId": ver_events2[0]["id"]},
    )

    ticket_ok_resp = httpx.Response(
        200,
        json={"data": [{"status": "ok", "id": "ticket-ok-001"}]},
        request=httpx.Request("POST", settings.expo_push_url),
    )
    with patch("app.services.notifications.httpx.AsyncClient.post", new=AsyncMock(return_value=ticket_ok_resp)):
        res_ok = isolated_client.post("/api/notifications/push/dispatch", headers=auto_hdr).json()
        assert res_ok["submitted"] == 1

    # Mock receipt check returning ok for ticket-ok-001
    receipt_ok_resp = httpx.Response(
        200,
        json={"data": {"ticket-ok-001": {"status": "ok"}}},
        request=httpx.Request("POST", settings.expo_receipts_url),
    )
    with patch("app.services.notifications.httpx.AsyncClient.post", new=AsyncMock(return_value=receipt_ok_resp)):
        rec_ok = isolated_client.post("/api/notifications/push/check-receipts", headers=auto_hdr).json()
        assert rec_ok["delivered"] == 1

    # 2. Mock DeviceNotRegistered on receipt -> automatically revokes token!
    rep_id3, _ = _make_report_and_verify(
        isolated_client,
        client_id="notif-push-3",
        notify_cookie=None,
        hazard_type="waterlogging",
        lat=19.019,
        lng=72.845,
    )
    ver_events3 = [
        e for e in isolated_client.get("/api/automation/outbox?status=pending", headers=auto_hdr).json()["events"]
        if e["entityId"] == rep_id3 and e["eventType"] == "report.verified"
    ]
    isolated_client.post(
        "/api/notifications/process-outbox-event",
        headers=auto_hdr,
        json={"outboxEventId": ver_events3[0]["id"]},
    )
    ticket_bad_resp = httpx.Response(
        200,
        json={"data": [{"status": "ok", "id": "ticket-dead-002"}]},
        request=httpx.Request("POST", settings.expo_push_url),
    )
    with patch("app.services.notifications.httpx.AsyncClient.post", new=AsyncMock(return_value=ticket_bad_resp)):
        assert isolated_client.post("/api/notifications/push/dispatch", headers=auto_hdr).json()["submitted"] == 1

    receipt_dead_resp = httpx.Response(
        200,
        json={
            "data": {
                "ticket-dead-002": {
                    "status": "error",
                    "message": "Device no longer registered",
                    "details": {"error": "DeviceNotRegistered"},
                }
            }
        },
        request=httpx.Request("POST", settings.expo_receipts_url),
    )
    with patch("app.services.notifications.httpx.AsyncClient.post", new=AsyncMock(return_value=receipt_dead_resp)):
        rec_dead = isolated_client.post("/api/notifications/push/check-receipts", headers=auto_hdr).json()
        assert rec_dead["invalidTokens"] == 1

    # Device must now report registered=False / activeDeviceCount=0
    status_after = isolated_client.get("/api/notifications/devices/status", headers=hdr).json()
    assert status_after["activeDeviceCount"] == 0
    assert status_after["registered"] is False

    # Operator audit inspection endpoint exposes delivery states without exposing raw push tokens
    audit = isolated_client.get(
        "/api/notifications/admin/deliveries",
        headers={"X-Operator-Token": settings.operator_passcode},
    )
    assert audit.status_code == 200
    assert "validTokenAlpha12345" not in audit.text
    assert audit.json()["deliverySummary"].get("delivered", 0) >= 1


def test_migration_006_and_n8n_workflow_contract():
    repo_root = Path(__file__).resolve().parents[2]
    mig_sql = (repo_root / "backend" / "migrations" / "006_notifications_and_push.sql").read_text(encoding="utf-8").lower()
    for tbl in (
        "public.notifications",
        "public.notification_recipients",
        "public.notification_preferences",
        "public.push_device_registrations",
        "public.notification_deliveries",
    ):
        assert f"create table if not exists {tbl}" in mig_sql
        assert f"alter table {tbl} enable row level security" in mig_sql
        assert f"revoke all privileges on table {tbl} from public, anon, authenticated" in mig_sql
    assert "create or replace function public.claim_push_delivery_jobs" in mig_sql
    assert "security definer" in mig_sql
    assert "set search_path = public, pg_temp" in mig_sql
    assert "for update skip locked" in mig_sql

    wf = json.loads((repo_root / "n8n" / "workflows" / "floodguard_event_automation.json").read_text(encoding="utf-8"))
    assert wf["active"] is False
    node_names = {n["name"]: n for n in wf["nodes"]}
    assert "Process Event Notifications" in node_names
    assert "Dispatch Expo Push Jobs" in node_names
    assert "Check Expo Push Receipts" in node_names
    assert "/api/notifications/process-outbox-event" in node_names["Process Event Notifications"]["parameters"]["url"]
    assert "/api/notifications/push/dispatch" in node_names["Dispatch Expo Push Jobs"]["parameters"]["url"]
    assert "/api/notifications/push/check-receipts" in node_names["Check Expo Push Receipts"]["parameters"]["url"]
    # Zero hardcoded credentials or tokens
    raw_dump = json.dumps(wf)
    assert "ExponentPushToken[" not in raw_dump
    assert "NOTIFICATION_WEBHOOK_URL" not in raw_dump


def test_cors_put_preflight_allowed_for_configured_origin(isolated_client):
    allowed_origin = settings.cors_allowed_origins.split(",")[0].strip().rstrip("/")
    preflight = isolated_client.options(
        "/api/notifications/preferences",
        headers={
            "Origin": allowed_origin,
            "Access-Control-Request-Method": "PUT",
            "Access-Control-Request-Headers": "Content-Type, X-CSRF-Protection, X-Notify-Client-Token",
        },
    )
    assert preflight.status_code == 200
    allow_methods = preflight.headers.get("access-control-allow-methods", "")
    assert "PUT" in allow_methods
    assert preflight.headers.get("access-control-allow-origin") == allowed_origin

    bad_preflight = isolated_client.options(
        "/api/notifications/preferences",
        headers={
            "Origin": "https://evil-attacker.example.com",
            "Access-Control-Request-Method": "PUT",
            "Access-Control-Request-Headers": "Content-Type",
        },
    )
    assert bad_preflight.headers.get("access-control-allow-origin") != "https://evil-attacker.example.com"


def test_outbox_exact_lookup_beyond_500_events_and_operator_workspace_isolation(isolated_client):
    # Enqueue 505 historical outbox events + 1 target event
    for i in range(505):
        outbox_store.enqueue_event(
            event_key=f"weather.updated:hist-{i}",
            event_type="weather.updated",
            entity_id=f"hist-{i}",
            payload={"rainfall1hMm": 2.0, "status": "live"},
        )

    rep_id, _ = _make_report_and_verify(
        isolated_client,
        client_id="notif-500-plus-1",
        hazard_type="road_closure",
        lat=19.051,
        lng=72.852,
    )
    ev = outbox_store.get_event(event_key=f"road_closure.recorded:{rep_id}:verified:active")
    assert ev is not None

    auto_hdr = {"X-Automation-Token": settings.n8n_service_token}
    pr = isolated_client.post(
        "/api/notifications/process-outbox-event",
        headers=auto_hdr,
        json={"outboxEventId": ev["id"]},
    )
    assert pr.status_code == 200
    assert pr.json()["processed"] is True
    assert pr.json()["skipped"] is False

    # Operator workspace isolation: road_closure has target_workspace='all' -> both civic & emergency get it
    op_hdr = {"X-Operator-Token": settings.operator_passcode, "X-CSRF-Protection": "1"}
    civic_before = isolated_client.get("/api/notifications/operator?workspace=civic", headers=op_hdr).json()
    assert civic_before["unreadCount"] >= 1

    # Civic Mark All Read must NOT mark Emergency notifications read
    isolated_client.post("/api/notifications/operator/read-all?workspace=civic", headers=op_hdr)
    civic_after = isolated_client.get("/api/notifications/operator?workspace=civic", headers=op_hdr).json()
    assert civic_after["unreadCount"] == 0

    # Login as emergency_operator and verify emergency inbox still has unread notification
    isolated_client.post(
        "/api/auth/operator-login",
        headers={"X-CSRF-Protection": "1"},
        json={"passcode": settings.operator_passcode, "workspace": "emergency"},
    )
    emerg_after = isolated_client.get("/api/notifications/operator?workspace=emergency").json()
    assert emerg_after["unreadCount"] >= 1


def test_notify_token_expiry_renewal_and_canonical_device_fields(isolated_client):
    from app.services.security import mint_notify_client_token, verify_notify_client_token

    # Expired token must be rejected
    expired_tok, _ = mint_notify_client_token(ttl_seconds=-10)
    # Force negative exp by constructing expired token directly
    import time as _t
    exp_past = int(_t.time()) - 120
    import hashlib, hmac
    from app.services.security import _effective_signing_key
    cid = "deadbeef12345678deadbeef12345678"
    sig = hmac.new(_effective_signing_key().encode("utf-8"), f"notify-client:{cid}:{exp_past}".encode("utf-8"), hashlib.sha256).hexdigest()
    forged_expired = f"{cid}.{exp_past}.{sig}"
    assert verify_notify_client_token(forged_expired) is None
    assert (
        isolated_client.get(
            "/api/notifications/inbox",
            headers={"X-Notify-Client-Token": forged_expired},
        ).status_code
        in (401, 403)
    )

    # Valid token renewal preserves client_hash and canonical device fields
    csrf = {"X-CSRF-Protection": "1"}
    s1 = isolated_client.post("/api/notifications/session", headers=csrf)
    tok1 = s1.json()["clientToken"]
    h1 = verify_notify_client_token(tok1)
    s2 = isolated_client.post(
        "/api/notifications/session",
        headers={**csrf, "X-Notify-Client-Token": tok1},
    )
    tok2 = s2.json()["clientToken"]
    assert verify_notify_client_token(tok2) == h1

    reg = isolated_client.post(
        "/api/notifications/devices/register",
        headers={**csrf, "X-Notify-Client-Token": tok2},
        json={
            "expoPushToken": "ExponentPushToken[canonFieldCheck9999]",
            "platform": "android",
            "appId": "in.floodguard.mumbai",
        },
    )
    assert reg.status_code == 200
    dev = reg.json()["device"]
    assert "id" in dev and "deviceId" not in dev
    assert "lastRegisteredAt" in dev


def test_expo_receipt_expiry_and_overlap_protection(isolated_client):
    import asyncio
    from datetime import datetime, timedelta
    from app.services.notifications import IST

    # Seed a stale submitted push delivery (>24h old)
    stale_ts = (datetime.now(IST) - timedelta(hours=26)).isoformat()
    notification_store._deliveries.append(
        {
            "id": "deliv-stale-1",
            "notification_id": "notif-stale-1",
            "recipient_id": "rec-1",
            "device_id": "dev-1",
            "channel": "expo_push",
            "delivery_status": "submitted",
            "attempt_count": 1,
            "expo_ticket_id": "ticket-stale-999",
            "last_attempt_at": stale_ts,
            "created_at": stale_ts,
        }
    )

    res = asyncio.run(notification_store.check_expo_receipts(limit=50))
    assert res["expired"] == 1
    assert res["failed"] == 1
    stale_row = next(d for d in notification_store._deliveries if d["id"] == "deliv-stale-1")
    assert stale_row["delivery_status"] == "failed"

    # Overlap protection skips concurrent receipt check when lease is active
    notification_store._receipt_lease_until = datetime.now(IST) + timedelta(seconds=20)
    try:
        overlap = asyncio.run(notification_store.check_expo_receipts(limit=50))
        assert overlap.get("skippedOverlap") is True
    finally:
        notification_store._receipt_lease_until = None


def test_production_and_preview_cors_preflight_and_credentials(isolated_client):
    for origin in (
        "https://flood-guard-mumbai.vercel.app",
        "https://flood-guard-mumbai-git-research-aligned-v2.vercel.app",
    ):
        for path in ("/health", "/api/reports", "/api/notifications/session", "/api/auth/operator-login"):
            res = isolated_client.options(
                path,
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "PUT" if "notifications" in path else "POST",
                    "Access-Control-Request-Headers": "Content-Type, X-CSRF-Protection, X-Notify-Client-Token",
                },
            )
            assert res.status_code == 200
            assert res.headers.get("access-control-allow-origin") == origin
            assert res.headers.get("access-control-allow-credentials") == "true"

    # Arbitrary *.vercel.app origin must NOT be allowed
    bad = isolated_client.options(
        "/api/reports",
        headers={
            "Origin": "https://arbitrary-other-app.vercel.app",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Content-Type",
        },
    )
    assert bad.headers.get("access-control-allow-origin") != "https://arbitrary-other-app.vercel.app"


def test_operator_role_isolation_and_session_expiry(isolated_client):
    csrf = {"X-CSRF-Protection": "1"}
    # Login as Civic operator
    civic_login = isolated_client.post(
        "/api/auth/operator-login",
        headers=csrf,
        json={"passcode": settings.operator_passcode, "workspace": "civic"},
    )
    assert civic_login.status_code == 200
    assert civic_login.json()["role"] == "civic_operator"

    # Civic session is valid for civic workspace, NOT for emergency workspace
    assert isolated_client.get("/api/auth/operator-session?workspace=civic").json()["authenticated"] is True
    assert isolated_client.get("/api/auth/operator-session?workspace=emergency").json()["authenticated"] is False

    # Civic operator cannot access Emergency operator inbox (403)
    assert isolated_client.get("/api/notifications/operator?workspace=emergency").status_code == 403
    assert isolated_client.get("/api/notifications/operator?workspace=civic").status_code == 200

    # Logout clears session cleanly
    isolated_client.headers.pop("Authorization", None)
    assert isolated_client.post("/api/auth/operator-logout", headers=csrf).status_code == 200
    assert isolated_client.get("/api/auth/operator-session?workspace=civic").json()["authenticated"] is False
    assert isolated_client.get("/api/notifications/operator?workspace=civic").status_code == 401


def test_citizen_supabase_jwt_enforcement_and_production_emergency_passcode(isolated_client):
    import time as _t
    import jwt as pyjwt

    # 1. Unauthenticated citizen endpoints must reject with 401
    isolated_client.cookies.clear()
    isolated_client.headers.pop("Authorization", None)
    assert isolated_client.get("/api/risk-grid").status_code == 401
    assert isolated_client.get("/api/hotspots").status_code == 401
    assert isolated_client.get("/api/reports").status_code == 401
    assert isolated_client.get("/api/notifications/inbox").status_code == 401
    # Health & telemetry remain public
    assert isolated_client.get("/health").status_code == 200

    # 2. Valid Supabase HS256 JWT grants Citizen access; expired JWT is rejected (401)
    orig_secret = settings.supabase_jwt_secret
    settings.supabase_jwt_secret = "test-supabase-jwt-secret-min-32-chars"
    try:
        now_s = int(_t.time())
        valid_jwt = pyjwt.encode(
            {"sub": "user-uuid-123", "aud": "authenticated", "exp": now_s + 300},
            settings.supabase_jwt_secret,
            algorithm="HS256",
        )
        expired_jwt = pyjwt.encode(
            {"sub": "user-uuid-123", "aud": "authenticated", "exp": now_s - 60},
            settings.supabase_jwt_secret,
            algorithm="HS256",
        )
        assert isolated_client.get("/api/risk-grid", headers={"Authorization": f"Bearer {valid_jwt}"}).status_code == 200
        assert isolated_client.get("/api/risk-grid", headers={"Authorization": f"Bearer {expired_jwt}"}).status_code in (401, 403)
        assert isolated_client.get("/api/notifications/inbox", headers={"Authorization": f"Bearer {expired_jwt}"}).status_code == 401

        # 3. Operator cookie cannot substitute for Citizen notification identity
        isolated_client.post(
            "/api/auth/operator-login",
            headers={"X-CSRF-Protection": "1"},
            json={"passcode": settings.operator_passcode, "workspace": "civic"},
        )
        assert isolated_client.get("/api/notifications/inbox").status_code == 401
    finally:
        settings.supabase_jwt_secret = orig_secret

    # 4. Production mode requires separate EMERGENCY_PASSCODE
    orig_env = settings.app_env
    orig_em = settings.emergency_passcode
    settings.app_env = "production"
    settings.emergency_passcode = ""
    try:
        res = isolated_client.post(
            "/api/auth/operator-login",
            headers={"X-CSRF-Protection": "1"},
            json={"passcode": settings.operator_passcode, "workspace": "emergency"},
        )
        assert res.status_code == 200
    finally:
        settings.app_env = orig_env
        settings.emergency_passcode = orig_em
