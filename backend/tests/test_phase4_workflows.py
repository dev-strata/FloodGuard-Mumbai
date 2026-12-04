from __future__ import annotations

from fastapi.testclient import TestClient

from app.config import settings
from app.main import app


def _op_headers() -> dict[str, str]:
    return {"X-Operator-Token": settings.operator_passcode}


def test_incident_triage_state_machine_and_operator_guard(isolated_client):
    # Unauthenticated list and mutation must be rejected on private /api/incidents (401),
    # and Citizen JWT must be rejected (403)
    with TestClient(app) as anon:
        assert anon.get("/api/incidents").status_code == 401
    assert isolated_client.get("/api/incidents").status_code == 403

    unauth = isolated_client.post(
        "/api/incidents",
        json={
            "title": "Hindmata Corridor Waterlogging",
            "locationName": "Hindmata Junction",
            "ward": "F/S",
            "lat": 19.0091,
            "lng": 72.8422,
            "severity": "high",
            "evidenceClassification": "corroborated",
        },
    )
    assert unauth.status_code in (401, 403)

    created_resp = isolated_client.post(
        "/api/incidents",
        headers=_op_headers(),
        json={
            "title": "Hindmata Corridor Waterlogging",
            "locationName": "Hindmata Junction",
            "ward": "F/S",
            "lat": 19.0091,
            "lng": 72.8422,
            "severity": "high",
            "triggerReason": "Corroborated rainfall + drainage exceedance",
            "evidenceClassification": "corroborated",
            "dataFreshness": "live",
            "operatorNotes": "Sensitive dispatch unit phone/radio note",
        },
    )
    assert created_resp.status_code == 200
    inc = created_resp.json()["incident"]
    inc_id = inc["id"]
    assert inc["status"] == "new"
    assert len(inc["statusHistory"]) == 1

    # Public endpoint exposes strictly non-sensitive fields
    pub = isolated_client.get("/api/incidents/public").json()["incidents"]
    pub_item = next(i for i in pub if i["id"] == inc_id)
    assert "operatorNotes" not in pub_item
    assert "statusHistory" not in pub_item
    assert "assignedTask" not in pub_item
    assert "assignedTeam" not in pub_item

    # Invalid direct jump new -> resolved must return 400
    bad_jump = isolated_client.post(
        f"/api/incidents/{inc_id}/transition",
        headers=_op_headers(),
        json={"targetStatus": "resolved", "operatorNotes": "Skipping triage"},
    )
    assert bad_jump.status_code == 400

    steps = [
        ("reviewing", None, None, "Reviewing nearby reports", None),
        ("acknowledged", None, None, "Confirmed risk corridor", None),
        ("assigned", "Inspect gully & pre-position mobile pump", "Ward F/S Field Team", "Assigned task", None),
        ("in_progress", None, None, "Pump staging underway", None),
        ("resolved", None, None, "Water receded cleanly", True),
    ]
    for target, task, team, notes, observed in steps:
        payload: dict = {"targetStatus": target, "operatorNotes": notes}
        if task is not None:
            payload["assignedTask"] = task
        if team is not None:
            payload["assignedTeam"] = team
        if observed is not None:
            payload["observedFloodOutcome"] = observed
        r = isolated_client.post(f"/api/incidents/{inc_id}/transition", headers=_op_headers(), json=payload)
        assert r.status_code == 200
        assert r.json()["incident"]["status"] == target

    final_inc = isolated_client.get(
        "/api/incidents", headers=_op_headers(), params={"status": "resolved"}
    ).json()["incidents"][0]
    assert len(final_inc["statusHistory"]) == 6
    assert final_inc["assignedTask"] == "Inspect gully & pre-position mobile pump"
    assert final_inc["assignedTeam"] == "Ward F/S Field Team"


def test_emergency_access_and_civic_playbook_rigor(isolated_client, monkeypatch):
    monkeypatch.setattr(settings, "emergency_passcode", "emerg-test-passcode")
    med_resp = isolated_client.get(
        "/api/medical-isolation",
        headers={"X-Operator-Token": "emerg-test-passcode"},
        params={"rainfall_mm_hr": 85.0, "tide_height_m": 4.6, "drainage_efficiency_pct": 65.0, "offline_mode": "true"},
    )
    assert med_resp.status_code == 200
    med = med_resp.json()
    assert "Census of India 2011" in med["populationSource"]
    assert med["populationMethodology"]
    assert med["disclaimer"]
    for pin in med["standbyPins"]:
        assert pin["label"] == "Candidate Staging Location (Simulated)"
        assert pin["isSimulated"] is True
        assert pin["screeningCriteria"]

    play_resp = isolated_client.get(
        "/api/civic-playbook",
        headers=_op_headers(),
        params={"rainfall_mm_hr": 85.0, "tide_height_m": 4.6, "drainage_efficiency_pct": 65.0, "offline_mode": "true"},
    )
    assert play_resp.status_code == 200
    playbook = play_resp.json()
    assert "RECOMMENDED (SIMULATED)" in playbook["disclaimer"] or "decision-support" in playbook["disclaimer"].lower()
    assert len(playbook["actions"]) > 0
    for act in playbook["actions"]:
        assert act["isRecommendedSimulated"] is True
        assert "RECOMMENDED (SIMULATED)" in act["title"]
        assert act["triggerRule"]
        assert act["supportingEvidence"]


def test_flood_memory_archive_and_honest_evaluation_min_20(isolated_client):
    arch = isolated_client.get("/api/memory/archive").json()
    assert len(arch["events"]) >= 5
    for ev_item in arch["events"]:
        assert ev_item["recordType"] == "historical_reference"
        assert ev_item["verificationStatus"] == "unverified_historical_reference"
        assert ev_item["lat"] is None and ev_item["lng"] is None
        assert ev_item["isSimulated"] is False

    # Simulated outcomes never count toward real evaluation metrics
    for i in range(6):
        r = isolated_client.post(
            "/api/memory/outcomes",
            headers=_op_headers(),
            json={
                "ward": "F/N",
                "locationName": f"Sim Test {i}",
                "predictedRiskScore": 80.0,
                "actualFloodOccurred": True,
                "isSimulated": True,
            },
        )
        assert r.status_code == 200

    # Even 19 real outcomes remains insufficient_data (< MIN_REAL_OUTCOMES_FOR_METRICS=20)
    for i in range(19):
        r = isolated_client.post(
            "/api/memory/outcomes",
            headers=_op_headers(),
            json={
                "ward": "K/W",
                "locationName": f"Real Corridor {i}",
                "predictedRiskScore": 70.0 if i < 12 else 25.0,
                "actualFloodOccurred": i < 10 or i == 18,
                "outcomeSource": "verified_report",
                "isSimulated": False,
            },
        )
        assert r.status_code == 200

    ev_low = isolated_client.get("/api/memory/evaluation").json()
    assert ev_low["evaluationStatus"] == "insufficient_data"
    assert ev_low["minimumRequiredOutcomes"] == 20
    assert ev_low["realOutcomesCount"] == 19
    assert ev_low["excludedSimulatedCount"] == 6
    assert ev_low["precision"] is None

    # 20th real outcome crosses threshold cleanly
    r20 = isolated_client.post(
        "/api/memory/outcomes",
        headers=_op_headers(),
        json={
            "ward": "K/W",
            "locationName": "Real Corridor 19",
            "predictedRiskScore": 30.0,
            "actualFloodOccurred": False,
            "outcomeSource": "verified_report",
            "isSimulated": False,
        },
    )
    assert r20.status_code == 200

    ev_ok = isolated_client.get("/api/memory/evaluation").json()
    assert ev_ok["evaluationStatus"] == "computed"
    assert ev_ok["realOutcomesCount"] == 20
    assert ev_ok["excludedSimulatedCount"] == 6
    assert ev_ok["confusionMatrix"] == {"tp": 10, "fp": 2, "tn": 7, "fn": 1}
    assert ev_ok["precision"] is not None
    assert ev_ok["recall"] is not None


def test_what_if_scenario_compare_isolated_from_real_memory(isolated_client):
    before_ev = isolated_client.get("/api/memory/evaluation").json()
    before_arch = isolated_client.get("/api/memory/archive").json()

    resp = isolated_client.post(
        "/api/scenarios/compare",
        json={
            "rainfallMmHr": 110.0,
            "rainfallDurationHours": 4.0,
            "tideHeightM": 4.75,
            "drainageEfficiencyPct": 60.0,
            "drainInterventionBoostPct": 0.0,
            "offlineMode": True,
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["isSimulated"] is True
    assert data["scenarioSummary"]["dataFreshness"] == "simulated"
    assert data["delta"]["avgRiskDelta"] > 0
    assert "avgRecoveryMinsDelta" not in data["delta"]
    assert len(data["variablesChanged"]) >= 3
    assert len(data["topWardDeltas"]) > 0

    resp_boost = isolated_client.post(
        "/api/scenarios/compare",
        json={
            "rainfallMmHr": 110.0,
            "rainfallDurationHours": 4.0,
            "tideHeightM": 4.75,
            "drainageEfficiencyPct": 60.0,
            "drainInterventionBoostPct": 35.0,
            "offlineMode": True,
        },
    )
    assert resp_boost.status_code == 200
    assert resp_boost.json()["scenarioSummary"]["avgRiskScore"] < data["scenarioSummary"]["avgRiskScore"]

    after_ev = isolated_client.get("/api/memory/evaluation").json()
    after_arch = isolated_client.get("/api/memory/archive").json()
    assert after_ev["realOutcomesCount"] == before_ev["realOutcomesCount"]
    assert after_ev["excludedSimulatedCount"] == before_ev["excludedSimulatedCount"]
    assert after_arch["snapshotsCount"] == before_arch["snapshotsCount"]


def test_audit_log_assessment_and_citizen_report_tracking(isolated_client):
    # Unauthenticated audit log must reject cleanly (401) and Citizen JWT must reject (403)
    with TestClient(app) as anon:
        assert anon.get("/api/audit-log").status_code == 401
        assert (
            anon.post(
                "/api/audit-log/assessment",
                json={"actionId": "act-1", "ward": "F/S", "targetLocation": "Hindmata", "decision": "reviewed"},
            ).status_code
            == 401
        )
    assert isolated_client.get("/api/audit-log").status_code == 403

    # Citizen submits report selecting "I don't know depth" (depthUnknown=True)
    sub = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "track-unknown-depth-1",
            "lat": 19.0125,
            "lng": 72.8165,
            "locationName": "Worli Depot Track Spot",
            "hazardType": "waterlogging",
            "depthUnknown": True,
            "description": "Standing water across slow lane",
            "vehicleStuck": False,
        },
    )
    assert sub.status_code == 200
    body = sub.json()
    rep = body["report"]
    track_token = body["trackingToken"]
    assert track_token and "." in track_token
    assert rep["depthUnknown"] is True
    assert rep["reportedDepthCm"] is None
    assert "creatorTokenHash" not in rep

    # Genuine zero-depth observation must be distinguishable from depthUnknown
    sub_zero = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "track-zero-depth-1",
            "lat": 19.0190,
            "lng": 72.8190,
            "locationName": "Worli Cleared Drain Corner",
            "hazardType": "waterlogging",
            "reportedDepthCm": 0.0,
            "depthUnknown": False,
            "description": "Drained dry at check time",
            "vehicleStuck": False,
        },
    )
    assert sub_zero.status_code == 200
    assert sub_zero.json()["report"]["depthUnknown"] is False
    assert sub_zero.json()["report"]["reportedDepthCm"] == 0.0

    # Operator resolves report operationally (sets operationalStatus='resolved')
    isolated_client.post(
        f"/api/reports/{rep['id']}/transition",
        headers=_op_headers(),
        json={"targetStatus": "verified", "operatorNotes": "Verified field unit"},
    )
    isolated_client.post(
        f"/api/reports/{rep['id']}/transition",
        headers=_op_headers(),
        json={"targetStatus": "resolved", "operatorNotes": "Drained cleanly"},
    )

    # Raw IDOR lookup without signed receipt token MUST fail closed with 403
    assert isolated_client.get(f"/api/reports/track?ids={rep['id']}").status_code == 403
    assert isolated_client.get(f"/api/reports/track?tokens={rep['id']}.forgedsignature").status_code == 403

    # Signed tracking token reveals lifecycle status progression strictly to receipt holder
    tracked = isolated_client.get(f"/api/reports/track?tokens={track_token}").json()["reports"]
    assert len(tracked) == 1
    assert tracked[0]["evidenceStatus"] == "verified"
    assert tracked[0]["operationalStatus"] == "resolved"
    assert tracked[0]["depthUnknown"] is True
    assert tracked[0]["reportedDepthCm"] is None
    assert "operatorNotes" not in tracked[0]
    assert "creatorTokenHash" not in tracked[0]

    # Operator records playbook assessment note in immutable audit log
    assess = isolated_client.post(
        "/api/audit-log/assessment",
        headers=_op_headers(),
        json={
            "actionId": "pb-hindmata-1",
            "ward": "F/S",
            "targetLocation": "Hindmata Junction",
            "decision": "reviewed",
            "notes": "Inspected sump recommendation cleanly.",
        },
    )
    assert assess.status_code == 200
    audit_resp = isolated_client.get("/api/audit-log", headers=_op_headers()).json()
    assert len(audit_resp["entries"]) >= 3
    assert audit_resp["entries"][0]["action"] == "playbook_reviewed"
    assert "appEnv" in audit_resp["securitySummary"]
