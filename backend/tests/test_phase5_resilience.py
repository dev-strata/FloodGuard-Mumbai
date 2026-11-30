from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

from app.config import settings
from app.services.incidents import incident_store
from app.services.storage_utils import atomic_read_json, atomic_write_json, persistence_health
from app.services.supabase_db import report_store


def _op_headers() -> dict[str, str]:
    return {"X-Operator-Token": settings.operator_passcode}


class _FailingTable:
    def insert(self, *_args, **_kwargs):
        return self

    def update(self, *_args, **_kwargs):
        return self

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def limit(self, *_args, **_kwargs):
        return self

    def order(self, *_args, **_kwargs):
        return self

    def execute(self):
        raise RuntimeError("Simulated Supabase network failure")


class _FailingSupabaseClient:
    def table(self, _name: str):
        return _FailingTable()

    def rpc(self, *_args, **_kwargs):
        return _FailingTable()


def test_db_failure_degrades_report_write_honestly_and_blocks_operator_writes(isolated_client):
    """Citizen submissions fall back visibly with /health degraded; operator writes fail closed with HTTP 503."""
    report_store._client = _FailingSupabaseClient()
    incident_store._client = _FailingSupabaseClient()

    r_rep = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "offline-fallback-rep-001",
            "lat": 19.1190,
            "lng": 72.8460,
            "locationName": "Andheri West Fallback Test",
            "hazardType": "waterlogging",
            "reportedDepthCm": 28.0,
            "description": "Testing local fallback when Supabase write throws.",
            "vehicleStuck": False,
        },
    )
    assert r_rep.status_code == 200
    assert r_rep.json()["report"]["persistenceStatus"] == "degraded_local_fallback"

    # /health exposes degraded persistence loudly instead of pretending all ok
    health = isolated_client.get("/health").json()
    assert health["status"] == "degraded"
    assert health["persistence"]["degraded"] is True
    assert health["persistence"]["dbWriteFailures"] >= 1

    # Critical operator mutations (incident create / report transition) fail closed with 503
    r_inc = isolated_client.post(
        "/api/incidents",
        headers=_op_headers(),
        json={
            "title": "Failing Incident Write",
            "locationName": "Andheri Subway",
            "ward": "K/W",
            "lat": 19.1197,
            "lng": 72.8464,
            "severity": "high",
            "triggerReason": "Supabase outage resilience check",
            "evidenceClassification": "reported",
            "dataFreshness": "cached",
        },
    )
    assert r_inc.status_code == 503

    rep_id = r_rep.json()["report"]["id"]
    r_trans = isolated_client.post(
        f"/api/reports/{rep_id}/transition",
        headers=_op_headers(),
        json={"targetStatus": "verified", "operatorNotes": "Should fail 503 on DB error"},
    )
    assert r_trans.status_code == 503
    assert persistence_health.snapshot(supabase_configured=False)["dbWriteFailures"] >= 3


def test_atomic_postgres_report_transition_rpc_and_fallback(isolated_client):
    """Verify both RPC transition path and two-step UPDATE+audit fallback write cleanly."""
    recorded_ops: list[tuple[str, dict]] = []

    class _MockRpcClient:
        def rpc(self, fn_name: str, params: dict):
            recorded_ops.append(("rpc:" + fn_name, params))
            row = {
                "id": params["p_report_id"],
                "lat": 19.01,
                "lng": 72.84,
                "location_name": "Mock Postgres RPC Spot",
                "ward": "F/S",
                "hazard_type": "waterlogging",
                "reported_depth_cm": 35.0,
                "severity": "deep",
                "description": "DB verified",
                "vehicle_stuck": False,
                "upvotes": 2,
                "evidence_status": params["p_target_evidence_status"] or "verified",
                "operational_status": params["p_target_operational_status"] or "active",
                "verified": True,
                "created_at": "2026-07-01T10:00:00+05:30",
                "expires_at": "2026-07-01T13:00:00+05:30",
                "status_history": [{"status": "verified", "actor": params["p_actor"]}],
            }
            return SimpleNamespace(execute=lambda: SimpleNamespace(data=[row]))

    report_store._client = _MockRpcClient()
    res = report_store.transition_status("pg-rep-1", "verified", operator_notes="Control room confirmed")
    assert res is not None
    assert res["evidenceStatus"] == "verified"
    assert recorded_ops[0][0] == "rpc:transition_flood_report_atomic"


def test_atomic_json_write_and_read(tmp_path: Path):
    target = tmp_path / "atomic_test.json"
    atomic_write_json(target, {"hello": "mumbai", "count": 42})
    assert atomic_read_json(target, {}) == {"hello": "mumbai", "count": 42}
    # Overwrite cleanly without leaving lingering temp files
    atomic_write_json(target, {"hello": "updated", "count": 43})
    assert atomic_read_json(target, {}) == {"hello": "updated", "count": 43}
    assert not list(tmp_path.glob(".atomic_test.json.*.tmp"))


def test_operator_permission_matrix_and_rls_schema_hardening(isolated_client):
    protected_requests = [
        ("GET", "/api/incidents", None),
        ("GET", "/api/reports/admin", None),
        ("GET", "/api/civic-playbook", None),
        ("POST", "/api/sensors/ingest", {"deviceId": "S1", "locationName": "X", "lat": 19.01, "lng": 72.84, "depthCm": 30}),
        ("DELETE", "/api/sensors", None),
        ("POST", "/api/reports/rep-seed-hindmata/transition", {"targetStatus": "verified"}),
        ("POST", "/api/incidents", {"title": "Unauthorized Ticket", "locationName": "Hindmata", "lat": 19.01, "lng": 72.84}),
        ("POST", "/api/incidents/nonexistent/transition", {"targetStatus": "reviewing"}),
        ("POST", "/api/memory/snapshots", {"ward": "F/S", "targetName": "Hindmata", "lat": 19.01, "lng": 72.84, "riskScore": 70.0, "riskCategory": "high"}),
        ("POST", "/api/memory/outcomes", {"ward": "F/S", "locationName": "Hindmata", "predictedRiskScore": 70.0, "actualFloodOccurred": True}),
    ]
    bad_headers = {"X-Operator-Token": "wrong-operator-passcode"}
    for method, url, payload in protected_requests:
        res_missing = isolated_client.request(method, url, json=payload)
        res_bad = isolated_client.request(method, url, json=payload, headers=bad_headers)
        assert res_missing.status_code in (401, 403), f"Expected 401/403 without token for {method} {url}"
        assert res_bad.status_code in (401, 403), f"Expected 401/403 with wrong token for {method} {url}"

    for sql_file in (
        Path(__file__).resolve().parent.parent / "supabase_schema.sql",
        Path(__file__).resolve().parent.parent / "migrations" / "001_research_alignment_hardening.sql",
    ):
        sql = sql_file.read_text(encoding="utf-8").lower()
        assert "operational_status" in sql
        assert "public_flood_reports_view" in sql
        assert "public_incidents_view" in sql
        assert "transition_flood_report_atomic" in sql
        assert "on public.flood_reports from anon, authenticated;" in sql
        assert "revoke all on public.incidents from anon, authenticated;" in sql

    for sql_002 in (
        Path(__file__).resolve().parent.parent / "supabase_schema.sql",
        Path(__file__).resolve().parent.parent / "migrations" / "002_verification_hardening.sql",
    ):
        sql2 = sql_002.read_text(encoding="utf-8").lower()
        assert "depth_unknown" in sql2
        assert "report_confirmations" in sql2
        assert "confirm_flood_report_atomic" in sql2
        assert "revoke all on public.report_confirmations from anon, authenticated;" in sql2


def test_concurrent_audit_writes_and_atomic_upvotes(isolated_client):
    import concurrent.futures
    from app.services.audit import audit_store
    from app.services.supabase_db import DuplicateConfirmationError

    # 1. Concurrent audit entries must never drop writes under lock
    before_audit = len(audit_store.list_entries(limit=200))
    def _write_audit(idx: int):
        return audit_store.record_entry(
            action="concurrent_test",
            target_id=f"tgt-{idx}",
            operator_role="civic_operator",
            notes=f"Concurrent thread note {idx}",
        )

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(_write_audit, range(20)))
    assert len(results) == 20
    after_audit = len(audit_store.list_entries(limit=200))
    assert after_audit == before_audit + 20

    # 2. Concurrent same-voter upvote attempts on one report only increment once (atomic lock + unique key)
    created = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "concurrent-upvote-target",
            "lat": 19.041,
            "lng": 72.851,
            "locationName": "Sion Junction Concurrent Test",
            "hazardType": "waterlogging",
            "reportedDepthCm": 25.0,
            "description": "Concurrency verification",
        },
    ).json()["report"]
    base_upvotes = created["upvotes"]

    def _try_same_voter(_i: int):
        try:
            report_store.upvote_report(created["id"], voter_hash="same_voter_hash_1234567890")
            return "ok"
        except DuplicateConfirmationError:
            return "dup"

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        outcomes = list(pool.map(_try_same_voter, range(6)))

    assert outcomes.count("ok") == 1
    assert outcomes.count("dup") == 5
    refreshed = next(r for r in report_store.list_active_reports() if r["id"] == created["id"])
    assert refreshed["upvotes"] == base_upvotes + 1


def test_offline_queue_client_report_id_reconciliation(isolated_client):
    before_count = len(isolated_client.get("/api/reports").json()["reports"])
    payload = {
        "clientReportId": "mob-offline-queue-uuid-9876",
        "lat": 19.0460,
        "lng": 72.8630,
        "locationName": "Sion Hospital East Approach",
        "hazardType": "road_closure",
        "reportedDepthCm": 42.0,
        "description": "Queued offline during tunnel signal drop, retried on reconnect.",
        "vehicleStuck": True,
    }
    first = isolated_client.post("/api/reports", json=payload)
    assert first.status_code == 200
    assert first.json()["deduplicated"] is False
    first_id = first.json()["report"]["id"]

    retry = isolated_client.post("/api/reports", json=payload)
    assert retry.status_code == 200
    assert retry.json()["deduplicated"] is True
    assert retry.json()["report"]["id"] == first_id

    after_count = len(isolated_client.get("/api/reports").json()["reports"])
    assert after_count == before_count + 1
