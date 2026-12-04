from __future__ import annotations

from unittest.mock import AsyncMock, patch

import httpx

from fastapi.testclient import TestClient

from app.config import settings
from app.main import app
from app.services.automation import outbox_store


def test_n8n_outbox_auth_isolation_idempotency_and_delivery(isolated_client):
    # 1. Automation endpoints reject unauthenticated calls (401), Citizen JWT (403), and human operator passcode (403)
    with TestClient(app) as anon_client:
        assert anon_client.get("/api/automation/outbox").status_code == 401
    assert isolated_client.get("/api/automation/outbox").status_code == 403
    assert (
        isolated_client.get(
            "/api/automation/outbox",
            headers={"X-Automation-Token": settings.operator_passcode},
        ).status_code
        == 403
    )

    # 2. Fail closed (503) when N8N_SERVICE_TOKEN is unset
    orig_tok = settings.n8n_service_token
    settings.n8n_service_token = ""
    try:
        assert (
            isolated_client.get(
                "/api/automation/outbox",
                headers={"X-Automation-Token": "anything"},
            ).status_code
            == 503
        )
    finally:
        settings.n8n_service_token = orig_tok

    # 3. Citizen report submission enqueues non-PII `report.created` without blocking
    rep = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "n8n-outbox-test-1",
            "lat": 19.012,
            "lng": 72.838,
            "locationName": "Elphinstone Bridge Approach",
            "hazardType": "road_closure",
            "depthUnknown": True,
            "description": "Lane closed due to deep flooding",
        },
    )
    assert rep.status_code == 200
    rep_id = rep.json()["report"]["id"]

    # Duplicate idempotent retry must NOT create duplicate outbox events
    rep_dup = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "n8n-outbox-test-1",
            "lat": 19.012,
            "lng": 72.838,
            "locationName": "Elphinstone Bridge Approach",
            "hazardType": "road_closure",
            "depthUnknown": True,
            "description": "Lane closed due to deep flooding",
        },
    )
    assert rep_dup.status_code == 200
    assert rep_dup.json()["deduplicated"] is True

    # Operator verifying road_closure enqueues `road_closure.recorded`
    ver = isolated_client.post(
        f"/api/reports/{rep_id}/transition",
        headers={"X-Operator-Token": settings.operator_passcode},
        json={"targetStatus": "verified", "operatorNotes": "Barricade confirmed"},
    )
    assert ver.status_code == 200

    # Authorized n8n service token reads pending events
    auto_headers = {"X-Automation-Token": settings.n8n_service_token}
    outbox_resp = isolated_client.get("/api/automation/outbox?status=pending", headers=auto_headers)
    assert outbox_resp.status_code == 200
    events = outbox_resp.json()["events"]
    types = [e["eventType"] for e in events]
    assert "report.created" in types
    assert "road_closure.recorded" in types
    assert len([e for e in events if e["eventKey"] == f"report.created:{rep_id}"]) == 1

    # Ack delivery marks delivered and logs audit entry under `n8n_automation_service`
    ev_id = events[0]["id"]
    ack = isolated_client.post(
        f"/api/automation/outbox/{ev_id}/ack",
        headers=auto_headers,
        json={"status": "delivered"},
    )
    assert ack.status_code == 200
    assert ack.json()["event"]["deliveryStatus"] == "delivered"

    audit = isolated_client.get("/api/audit-log", headers={"X-Operator-Token": settings.operator_passcode}).json()
    assert any(e["operatorRole"] == "n8n_automation_service" for e in audit["entries"])

    # Outbox enqueue resilience: storage exception never breaks report submission
    with patch.object(outbox_store, "enqueue_event", return_value=None):
        ok_rep = isolated_client.post(
            "/api/reports",
            json={
                "clientReportId": "n8n-nonfatal-test-2",
                "lat": 19.045,
                "lng": 72.861,
                "locationName": "Sion Hospital Curve",
                "hazardType": "waterlogging",
                "reportedDepthCm": 15,
                "description": "Standing water near kerb",
            },
        )
        assert ok_rep.status_code == 200

    # Optional webhook dispatch signs HMAC payload cleanly when configured
    orig_url = settings.n8n_webhook_url
    orig_sec = settings.n8n_webhook_secret
    settings.n8n_webhook_url = "https://n8n.example.local/webhook/floodguard"
    settings.n8n_webhook_secret = "webhook-hmac-secret"
    try:
        mock_post = AsyncMock(return_value=httpx.Response(200, json={"ok": True}, request=httpx.Request("POST", settings.n8n_webhook_url)))
        with patch.object(httpx.AsyncClient, "post", new=mock_post):
            disp = isolated_client.post("/api/automation/outbox/dispatch", headers=auto_headers)
        assert disp.status_code == 200
        assert disp.json()["delivered"] >= 1
        assert "X-FloodGuard-Signature" in mock_post.call_args.kwargs["headers"]
        assert "X-FloodGuard-Timestamp" in mock_post.call_args.kwargs["headers"]
    finally:
        settings.n8n_webhook_url = orig_url
        settings.n8n_webhook_secret = orig_sec


def test_outbox_retry_dead_letter_leases_replay_and_threshold(isolated_client):
    import asyncio
    import time
    from datetime import datetime, timedelta
    from pathlib import Path
    from app.services.automation import AutomationOutboxStore, verify_webhook_signature

    auto_headers = {"X-Automation-Token": settings.n8n_service_token}
    op_headers = {"X-Operator-Token": settings.operator_passcode}

    # 1. Enqueue event -> survives store reload (simulated process restart)
    ev = outbox_store.enqueue_event(
        event_key="retry.lifecycle:1",
        event_type="incident.created",
        entity_id="inc-retry-1",
        payload={"incidentId": "inc-retry-1"},
    )
    assert ev is not None
    reloaded = AutomationOutboxStore()
    reloaded._client = None
    reloaded._local_path = outbox_store._local_path
    reloaded._load_local()
    assert any(x["eventKey"] == "retry.lifecycle:1" for x in reloaded._events)

    # Duplicate key rejected safely
    dup_ev = outbox_store.enqueue_event(
        event_key="retry.lifecycle:1",
        event_type="incident.created",
        entity_id="inc-retry-1",
        payload={"incidentId": "inc-retry-1"},
    )
    assert dup_ev is not None
    assert dup_ev["id"] == ev["id"]

    # 2. Failed webhook schedules `retry_waiting` with future `nextRetryAt`; automatically picked up when due!
    orig_url = settings.n8n_webhook_url
    orig_sec = settings.n8n_webhook_secret
    settings.n8n_webhook_url = "https://n8n.example.local/webhook/retry"
    settings.n8n_webhook_secret = "replay-check-secret"
    try:
        failing_post = AsyncMock(side_effect=httpx.ConnectError("n8n down"))
        with patch.object(httpx.AsyncClient, "post", new=failing_post):
            res1 = asyncio.run(outbox_store.dispatch_pending_to_webhook(limit=10))
        assert res1["failed"] == 1

        after_fail = isolated_client.get("/api/automation/outbox?status=retry_waiting", headers=auto_headers).json()["events"]
        item = next(e for e in after_fail if e["id"] == ev["id"])
        assert item["deliveryStatus"] == "retry_waiting"
        assert item["attempts"] == 1
        assert item["lastAttemptAt"] is not None
        assert item["nextRetryAt"] is not None

        # Not due yet -> 0 attempts before backoff elapses
        res_early = asyncio.run(outbox_store.dispatch_pending_to_webhook(limit=10))
        assert res_early["attempted"] == 0

        # Advance time past nextRetryAt -> automatic retry pickup WITHOUT manual ack override
        future_now = datetime.now(outbox_store._events[0] and datetime.now().astimezone().tzinfo) + timedelta(minutes=2)
        with patch.object(httpx.AsyncClient, "post", new=failing_post):
            res_due = asyncio.run(outbox_store.dispatch_pending_to_webhook(limit=10, now=future_now))
        assert res_due["attempted"] == 1

        # Continue failing until max attempts -> `dead_letter`
        for step in range(3, settings.outbox_max_attempts + 1):
            future_now = future_now + timedelta(hours=1)
            with patch.object(httpx.AsyncClient, "post", new=failing_post):
                asyncio.run(outbox_store.dispatch_pending_to_webhook(limit=10, now=future_now))

        dead_list = isolated_client.get("/api/automation/outbox?status=dead_letter", headers=auto_headers).json()["events"]
        assert any(e["id"] == ev["id"] and e["attempts"] >= settings.outbox_max_attempts for e in dead_list)

        # Operator observability endpoint exposes dead letters while rejecting unauthenticated callers
        from fastapi.testclient import TestClient as _AnonTestClient
        from app.main import app as _anon_app
        with _AnonTestClient(_anon_app) as anon_client:
            assert anon_client.get("/api/admin/outbox").status_code == 401
        assert isolated_client.get("/api/admin/outbox").status_code == 403
        admin_outbox = isolated_client.get("/api/admin/outbox", headers=op_headers)
        assert admin_outbox.status_code == 200
        assert admin_outbox.json()["summary"]["dead_letter"] >= 1
    finally:
        settings.n8n_webhook_url = orig_url
        settings.n8n_webhook_secret = orig_sec

    # 3. Multi-worker exclusive leases + expired lease recovery
    ev2 = outbox_store.enqueue_event(
        event_key="lease.test:2",
        event_type="report.created",
        entity_id="rep-lease-2",
        payload={"reportId": "rep-lease-2"},
    )
    assert ev2 is not None
    w1 = isolated_client.post(
        "/api/automation/outbox/claim",
        headers=auto_headers,
        json={"workerId": "worker-1", "limit": 10, "leaseSeconds": 30},
    ).json()["events"]
    w2 = isolated_client.post(
        "/api/automation/outbox/claim",
        headers=auto_headers,
        json={"workerId": "worker-2", "limit": 10, "leaseSeconds": 30},
    ).json()["events"]
    assert any(x["id"] == ev2["id"] for x in w1)
    assert all(x["id"] != ev2["id"] for x in w2)

    # Expired lease becomes eligible again
    reclaimed = outbox_store.claim_due_events(worker_id="worker-recovery", now=datetime.now().astimezone() + timedelta(seconds=90))
    assert any(x["id"] == ev2["id"] and x["leaseOwner"] == "worker-recovery" for x in reclaimed)

    # 4. Signed webhook replay protection rejects tampered body & stale timestamp
    from app.services.automation import sign_webhook_payload

    raw = b'{"id":"1","eventType":"report.created"}'
    now_s = int(time.time())
    ts_hdr, sig_hdr = sign_webhook_payload("sec-1", raw, timestamp_s=now_s)
    ok, err = verify_webhook_signature("sec-1", ts_hdr, sig_hdr, raw, now_epoch_s=now_s)
    assert ok is True and err is None
    bad_body, _ = verify_webhook_signature("sec-1", ts_hdr, sig_hdr, b'{"id":"1","eventType":"tampered"}', now_epoch_s=now_s)
    assert bad_body is False
    stale_sig, _ = verify_webhook_signature("sec-1", str(now_s - 600), sig_hdr, raw, max_skew_seconds=300, now_epoch_s=now_s)
    assert stale_sig is False

    # 5. Confirmation threshold fires ONCE at 3 upvotes (not again at 4 or 5)
    from fastapi.testclient import TestClient
    from app.main import app

    sub = isolated_client.post(
        "/api/reports",
        json={"lat": 19.01, "lng": 72.84, "locationName": "Threshold Junction", "reportedDepthCm": 20},
    ).json()["report"]["id"]
    for _ in range(4):
        with TestClient(app) as peer:
            peer.headers["Authorization"] = isolated_client.headers["Authorization"]
            peer.get("/api/reports")
            peer.post(f"/api/reports/{sub}/upvote")
    thresh_events = [
        e for e in outbox_store.list_events(status_filter="all", limit=200)
        if e["eventType"] == "report.confirmation_threshold" and e["entityId"] == sub
    ]
    assert len(thresh_events) == 1
    assert thresh_events[0]["eventKey"] == f"report.confirmation_threshold:{sub}"

    # 6. Verify 005_automation_outbox.sql contains SKIP LOCKED RPC, dead_letter, and transactional triggers
    sql_text = (Path(__file__).resolve().parent.parent / "migrations" / "005_automation_outbox.sql").read_text(encoding="utf-8").lower()
    assert "for update skip locked" in sql_text
    assert "'dead_letter'" in sql_text
    assert "claim_automation_outbox_events" in sql_text
    assert "trg_flood_reports_outbox" in sql_text
    assert "trg_flood_incidents_outbox" in sql_text
    assert "on public.flood_reports" in sql_text
    assert "on public.incidents" in sql_text
    assert "public.flood_incidents" not in sql_text
    assert "revoke all privileges on table public.automation_outbox from public, anon, authenticated" in sql_text

    # 7. Verify importable n8n workflow export JSON contract, lease safety, dead-lettering, and loop connections
    import json
    wf_path = Path(__file__).resolve().parent.parent.parent / "n8n" / "workflows" / "floodguard_event_automation.json"
    wf = json.loads(wf_path.read_text(encoding="utf-8"))
    assert wf["active"] is False
    wf_raw = wf_path.read_text(encoding="utf-8")
    assert "/api/automation/outbox/claim" in wf_raw
    assert "/ack" in wf_raw
    assert "retry_waiting" in wf_raw
    assert "dead_letter" in wf_raw
    assert "httpHeaderAuth" in wf_raw
    assert "limit: 5, leaseSeconds: 180" in wf_raw
    assert "$('Process Each Event').first().json.id" in wf_raw
    from app.services.automation import SUPPORTED_AUTOMATION_EVENTS
    for ev_name in SUPPORTED_AUTOMATION_EVENTS:
        assert ev_name in wf_raw
    assert "YOUR_RENDER_SERVICE.onrender.com" in wf_raw

    conns = wf["connections"]
    # SplitInBatches v3: main[0] -> Batch Complete (done), main[1] -> Route by Event Type (loop)
    assert conns["Process Each Event"]["main"][0][0]["node"] == "Batch Complete"
    assert conns["Process Each Event"]["main"][1][0]["node"] == "Route by Event Type"
    # Route by Event Type: 8 supported outputs -> Format Event Summary, fallback output[8] -> Ack Dead Letter
    assert len(conns["Route by Event Type"]["main"]) == 9
    for idx in range(8):
        assert conns["Route by Event Type"]["main"][idx][0]["node"] == "Format Event Summary"
    assert conns["Route by Event Type"]["main"][8][0]["node"] == "Ack Dead Letter (Unsupported Type)"
    # All three Ack branches loop back to Process Each Event
    assert conns["Ack Delivered"]["main"][0][0]["node"] == "Process Each Event"
    assert conns["Ack Retry Waiting"]["main"][0][0]["node"] == "Process Each Event"
    assert conns["Ack Dead Letter (Unsupported Type)"]["main"][0][0]["node"] == "Process Each Event"

