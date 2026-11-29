from __future__ import annotations

from pathlib import Path

from app.config import settings
from app.services.incidents import incident_store
from app.services.supabase_db import report_store

OP_HEADERS = {"X-Operator-Token": settings.operator_passcode}
BAD_HEADERS = {"X-Operator-Token": "wrong-operator-passcode"}


class _FailingTable:
    def insert(self, *_args, **_kwargs):
        return self

    def update(self, *_args, **_kwargs):
        return self

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def execute(self):
        raise RuntimeError("Simulated Supabase network failure")


class _FailingSupabaseClient:
    def table(self, _name: str):
        return _FailingTable()


def test_supabase_write_failure_falls_back_gracefully(isolated_client):
    """If Supabase raises during insert/audit log, stores fall back cleanly to local persistence."""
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
    rep_id = r_rep.json()["report"]["id"]
    assert any(r["id"] == rep_id for r in isolated_client.get("/api/reports").json()["reports"])

    r_inc = isolated_client.post(
        "/api/incidents",
        headers=OP_HEADERS,
        json={
            "title": "Fallback Persistence Incident",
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
    assert r_inc.status_code == 200
    inc_id = r_inc.json()["incident"]["id"]
    assert any(i["id"] == inc_id for i in isolated_client.get("/api/incidents").json()["incidents"])


def test_operator_permission_matrix_and_rls_schema_hardening(isolated_client):
    """Every operator endpoint must enforce X-Operator-Token and SQL schema must harden RLS."""
    protected_requests = [
        ("GET", "/api/civic-playbook", None),
        ("POST", "/api/sensors/ingest", {"deviceId": "S1", "locationName": "X", "lat": 19.01, "lng": 72.84, "depthCm": 30}),
        ("DELETE", "/api/sensors", None),
        ("POST", "/api/reports/rep-seed-hindmata/transition", {"targetStatus": "verified"}),
        ("POST", "/api/incidents", {"title": "Unauthorized Ticket", "locationName": "Hindmata", "lat": 19.01, "lng": 72.84}),
        ("POST", "/api/incidents/nonexistent/transition", {"targetStatus": "reviewing"}),
        ("POST", "/api/memory/snapshots", {"ward": "F/S", "targetName": "Hindmata", "lat": 19.01, "lng": 72.84, "riskScore": 70.0, "riskCategory": "high"}),
        ("POST", "/api/memory/outcomes", {"ward": "F/S", "locationName": "Hindmata", "predictedRiskScore": 70.0, "actualFloodOccurred": True}),
    ]
    for method, url, payload in protected_requests:
        res_missing = isolated_client.request(method, url, json=payload)
        res_bad = isolated_client.request(method, url, json=payload, headers=BAD_HEADERS)
        assert res_missing.status_code in (401, 403), f"Expected 401/403 without token for {method} {url}"
        assert res_bad.status_code in (401, 403), f"Expected 401/403 with wrong token for {method} {url}"

    schema_path = Path(__file__).resolve().parent.parent / "supabase_schema.sql"
    schema_sql = schema_path.read_text(encoding="utf-8").lower()
    for tbl in (
        "public.flood_reports",
        "public.simulated_sensor_readings",
        "public.incidents",
        "public.prediction_snapshots",
        "public.flood_archive_events",
        "public.incident_outcomes",
        "public.operator_audit_log",
    ):
        assert f"alter table {tbl} enable row level security;" in schema_sql
    for priv_tbl in (
        "public.incidents",
        "public.prediction_snapshots",
        "public.incident_outcomes",
        "public.operator_audit_log",
    ):
        assert f"revoke all on {priv_tbl} from anon, authenticated;" in schema_sql


def test_offline_queue_client_report_id_reconciliation(isolated_client):
    """Retrying an offline-queued report with identical clientReportId deduplicates idempotently."""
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


def test_end_to_end_simulation_isolation(isolated_client):
    """Simulated sensors, scenarios, and simulated outcomes stay strictly tagged and never leak into real evaluation or reports."""
    initial_reports = isolated_client.get("/api/reports").json()["reports"]

    # Ingest simulated sensor
    sen = isolated_client.post(
        "/api/sensors/ingest",
        headers=OP_HEADERS,
        json={
            "deviceId": "SIM-MITHI-09",
            "locationName": "Mithi BKC Sensor",
            "lat": 19.0653,
            "lng": 72.8682,
            "depthCm": 52.0,
            "thresholdCm": 25.0,
            "ward": "H/E",
        },
    )
    assert sen.status_code == 200
    assert sen.json()["sensor"]["isSimulated"] is True

    sen_list = isolated_client.get("/api/sensors").json()
    assert sen_list["isSimulatedOnly"] is True
    assert len(sen_list["sensors"]) == 1

    # Simulated sensor does NOT inject fake citizen reports
    assert len(isolated_client.get("/api/reports").json()["reports"]) == len(initial_reports)

    # Run what-if scenario + record simulated outcome
    scen = isolated_client.post(
        "/api/scenarios/compare",
        json={"rainfallMmHr": 130.0, "rainfallDurationHours": 5.0, "tideHeightM": 4.9, "drainageEfficiencyPct": 55.0, "drainInterventionBoostPct": 0.0, "offlineMode": True},
    )
    assert scen.status_code == 200
    assert scen.json()["isSimulated"] is True

    sim_out = isolated_client.post(
        "/api/memory/outcomes",
        headers=OP_HEADERS,
        json={
            "ward": "H/E",
            "locationName": "Mithi BKC Sim",
            "predictedRiskScore": 88.0,
            "actualFloodOccurred": True,
            "isSimulated": True,
        },
    )
    assert sim_out.status_code == 200

    ev = isolated_client.get("/api/memory/evaluation").json()
    assert ev["evaluationStatus"] == "insufficient_data"
    assert ev["realOutcomesCount"] == 0
    assert ev["excludedSimulatedCount"] == 1
